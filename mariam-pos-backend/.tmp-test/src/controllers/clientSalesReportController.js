// Reporte "Ventas por clientes": ranking, comparación contra el periodo anterior,
// clientes en riesgo y detalle por cliente. Solo lectura.
//
// Reglas:
// - Las ventas canceladas no cuentan (ACTIVE_SALE_WHERE).
// - Venta neta por renglón = subTotal * (cantidad - devuelta) / cantidad (igual que
//   los demás reportes); si la venta no tiene renglones se usa Sale.total.
// - Sale solo se liga al cliente por NOMBRE (clientName), no por id. "Público en
//   General" agrupa: vacío, null, "Publico/Público en General" y "Cliente General".
import prisma from "../utils/prisma.js";
import { ACTIVE_SALE_WHERE } from "../utils/shifts.js";
import { paymentBreakdown } from "../utils/paymentMethods.js";

const GENERAL_LABEL = "Público en General";
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

const normalize = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();

const GENERAL_KEYS = new Set(["", "publico en general", "cliente general"]);
const isGeneralName = (name) => GENERAL_KEYS.has(normalize(name));
const clientKey = (name) => (isGeneralName(name) ? GENERAL_LABEL : String(name).trim());

const toYmd = (date) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};

/** Venta neta de una venta (descuenta devoluciones por renglón). */
function netRevenue(sale) {
  const details = sale.details ?? [];
  if (details.length === 0) return sale.total || 0;
  return details.reduce((sum, d) => {
    const qty = d.quantity || 0;
    if (qty <= 0) return sum;
    return sum + (d.subTotal || 0) * ((qty - (d.returnedQuantity || 0)) / qty);
  }, 0);
}

function parseRange(query) {
  const { start, end } = query;
  if (!DATE_RE.test(String(start ?? "")) || !DATE_RE.test(String(end ?? ""))) {
    return { error: "Indica start y end con formato YYYY-MM-DD." };
  }
  const from = new Date(`${start}T00:00:00.000`);
  const to = new Date(`${end}T23:59:59.999`);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
    return { error: "Rango de fechas inválido." };
  }
  const days = Math.round((new Date(`${end}T00:00:00.000`) - from) / DAY_MS) + 1;
  // Periodo anterior de la misma duración, inmediatamente antes.
  const prevTo = new Date(from.getTime() - 1);
  const prevFrom = new Date(`${toYmd(new Date(from.getTime() - days * DAY_MS))}T00:00:00.000`);
  return { start, end, from, to, days, prevFrom, prevTo };
}

const saleSelect = {
  id: true,
  folio: true,
  total: true,
  clientName: true,
  paymentMethod: true,
  createdAt: true,
  details: { select: { quantity: true, returnedQuantity: true, subTotal: true } },
};

function aggregate(sales) {
  const map = new Map();
  for (const sale of sales) {
    const key = clientKey(sale.clientName);
    const row =
      map.get(key) ||
      { name: key, isGeneral: key === GENERAL_LABEL, revenue: 0, tickets: 0, lastPurchase: null };
    row.revenue += netRevenue(sale);
    row.tickets += 1;
    if (!row.lastPurchase || sale.createdAt > row.lastPurchase) row.lastPurchase = sale.createdAt;
    map.set(key, row);
  }
  return map;
}

const round = (n) => Math.round((n || 0) * 100) / 100;

/** GET /sales/by-client/report?start=YYYY-MM-DD&end=YYYY-MM-DD&cashRegister= */
export const getClientSalesReport = async (req, res) => {
  try {
    const range = parseRange(req.query);
    if (range.error) return res.status(400).json({ error: range.error });
    const { cashRegister } = req.query;

    const base = { ...ACTIVE_SALE_WHERE, ...(cashRegister ? { cashRegister } : {}) };

    const [currentSales, previousSales] = await Promise.all([
      prisma.sale.findMany({
        where: { ...base, createdAt: { gte: range.from, lte: range.to } },
        select: saleSelect,
      }),
      prisma.sale.findMany({
        where: { ...base, createdAt: { gte: range.prevFrom, lte: range.prevTo } },
        select: saleSelect,
      }),
    ]);

    const current = aggregate(currentSales);
    const previous = aggregate(previousSales);

    // Fiado pendiente por nombre de cliente (ClientCredit sí liga por id).
    const credits = await prisma.clientCredit.findMany({
      where: { status: { in: ["PENDING", "PARTIALLY_PAID"] } },
      select: { remainingAmount: true, client: { select: { name: true } } },
    });
    const pendingCredit = new Map();
    for (const credit of credits) {
      const key = clientKey(credit.client?.name);
      pendingCredit.set(key, (pendingCredit.get(key) || 0) + (credit.remainingAmount || 0));
    }

    // Última compra histórica (no solo del periodo) de los clientes que importan.
    const names = new Set([...current.keys(), ...previous.keys()]);
    const lastRows = await prisma.sale.groupBy({
      by: ["clientName"],
      where: base,
      _max: { createdAt: true },
    });
    const lastPurchaseAll = new Map();
    for (const row of lastRows) {
      const key = clientKey(row.clientName);
      const at = row._max.createdAt;
      if (at && (!lastPurchaseAll.get(key) || at > lastPurchaseAll.get(key))) lastPurchaseAll.set(key, at);
    }

    const revenue = [...current.values()].reduce((s, r) => s + r.revenue, 0);
    const tickets = [...current.values()].reduce((s, r) => s + r.tickets, 0);
    const prevRevenue = [...previous.values()].reduce((s, r) => s + r.revenue, 0);
    const prevTickets = [...previous.values()].reduce((s, r) => s + r.tickets, 0);
    const general = current.get(GENERAL_LABEL);

    const clients = [...current.values()].map((row) => {
      const prev = previous.get(row.name);
      return {
        name: row.name,
        isGeneral: row.isGeneral,
        revenue: round(row.revenue),
        tickets: row.tickets,
        avgTicket: round(row.tickets ? row.revenue / row.tickets : 0),
        lastPurchase: row.lastPurchase,
        prevRevenue: round(prev?.revenue || 0),
        prevTickets: prev?.tickets || 0,
        sharePct: revenue > 0 ? round((row.revenue / revenue) * 100) : 0,
        pendingCredit: round(pendingCredit.get(row.name) || 0),
      };
    });

    // Clientes identificados que compraron el periodo anterior y este no.
    const atRisk = [...previous.values()]
      .filter((row) => !row.isGeneral && !current.has(row.name))
      .map((row) => ({
        name: row.name,
        prevRevenue: round(row.revenue),
        prevTickets: row.tickets,
        lastPurchase: lastPurchaseAll.get(row.name) || row.lastPurchase,
        pendingCredit: round(pendingCredit.get(row.name) || 0),
      }))
      .sort((a, b) => b.prevRevenue - a.prevRevenue);

    void names;
    res.json({
      period: {
        start: range.start,
        end: range.end,
        days: range.days,
        prevStart: toYmd(range.prevFrom),
        prevEnd: toYmd(range.prevTo),
      },
      totals: {
        revenue: round(revenue),
        tickets,
        avgTicket: round(tickets ? revenue / tickets : 0),
        prevRevenue: round(prevRevenue),
        prevTickets,
        generalRevenue: round(general?.revenue || 0),
        identifiedRevenue: round(revenue - (general?.revenue || 0)),
        identifiedClients: clients.filter((c) => !c.isGeneral).length,
      },
      clients,
      atRisk,
    });
  } catch (error) {
    console.error("Error en reporte de ventas por cliente:", error);
    res.status(500).json({ error: "Error al generar el reporte de ventas por cliente" });
  }
};

/** GET /sales/by-client/detail?name=&start=&end=&cashRegister= */
export const getClientSalesDetail = async (req, res) => {
  try {
    const range = parseRange(req.query);
    if (range.error) return res.status(400).json({ error: range.error });
    const name = String(req.query.name ?? "");
    if (!name.trim()) return res.status(400).json({ error: "Indica el nombre del cliente." });
    const { cashRegister } = req.query;

    const wantsGeneral = isGeneralName(name);
    const where = {
      ...ACTIVE_SALE_WHERE,
      createdAt: { gte: range.from, lte: range.to },
      ...(cashRegister ? { cashRegister } : {}),
    };
    // Filtrar por nombre en memoria (los nombres de "general" tienen varias formas
    // y SQLite no normaliza acentos).
    const sales = (
      await prisma.sale.findMany({
        where,
        select: {
          ...saleSelect,
          details: {
            select: { productName: true, quantity: true, returnedQuantity: true, subTotal: true },
          },
        },
        orderBy: { createdAt: "desc" },
      })
    ).filter((sale) =>
      wantsGeneral ? isGeneralName(sale.clientName) : String(sale.clientName ?? "").trim() === name.trim(),
    );

    // Productos favoritos (por importe neto).
    const products = new Map();
    for (const sale of sales) {
      for (const d of sale.details) {
        const qty = d.quantity || 0;
        if (qty <= 0) continue;
        const netQty = qty - (d.returnedQuantity || 0);
        const key = d.productName || "Sin nombre";
        const row = products.get(key) || { name: key, quantity: 0, revenue: 0 };
        row.quantity += netQty;
        row.revenue += (d.subTotal || 0) * (netQty / qty);
        products.set(key, row);
      }
    }
    const topProducts = [...products.values()]
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 5)
      .map((p) => ({ name: p.name, quantity: round(p.quantity), revenue: round(p.revenue) }));

    // Mezcla de métodos de pago (los mixtos se reparten por parte).
    const methods = { Efectivo: 0, Tarjeta: 0, Transferencia: 0, Monedero: 0, Regalo: 0, Otros: 0 };
    for (const sale of sales) {
      const b = paymentBreakdown(sale.paymentMethod, sale.total);
      methods.Efectivo += b.cash;
      methods.Tarjeta += b.card;
      methods.Transferencia += b.transfer;
      methods.Monedero += b.wallet;
      methods.Regalo += b.gift;
      methods.Otros += b.other;
    }
    const paymentMix = Object.entries(methods)
      .filter(([, total]) => total > 0)
      .map(([method, total]) => ({ method, total: round(total) }))
      .sort((a, b) => b.total - a.total);

    const recentSales = sales.slice(0, 5).map((s) => ({
      id: s.id,
      folio: s.folio,
      createdAt: s.createdAt,
      total: round(netRevenue(s)),
      paymentMethod: s.paymentMethod,
    }));

    res.json({ topProducts, paymentMix, recentSales });
  } catch (error) {
    console.error("Error en detalle de ventas por cliente:", error);
    res.status(500).json({ error: "Error al obtener el detalle del cliente" });
  }
};
