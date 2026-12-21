// Reporte "Ventas por productos": qué se vende, qué deja margen, qué se agota y
// qué no se mueve. Solo lectura.
//
// Reglas:
// - Las ventas canceladas no cuentan (ACTIVE_SALE_WHERE).
// - Neto por renglón = subTotal * (cantidad - devuelta) / cantidad.
// - Unidades = unidad BASE del producto (baseUnitQuantity), para comparar con el
//   inventario; si no existe se usa la cantidad vendida.
// - El margen usa el costo ACTUAL del producto (SaleDetail no guarda el costo del
//   momento), por eso es un margen estimado. Sin costo registrado (0/null) el
//   producto no entra al cálculo de margen.
import prisma from "../utils/prisma.js";
import { ACTIVE_SALE_WHERE } from "../utils/shifts.js";

const NO_DEPARTMENT = "Sin departamento";
const NO_CATEGORY = "Sin categoría";
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const round = (n) => Math.round((n || 0) * 100) / 100;

const toYmd = (date) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};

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
  const prevTo = new Date(from.getTime() - 1);
  const prevFrom = new Date(`${toYmd(new Date(from.getTime() - days * DAY_MS))}T00:00:00.000`);
  return { start, end, from, to, days, prevFrom, prevTo };
}

/** Neto de un renglón: cantidad/unidades base/importe descontando devoluciones. */
function netLine(d) {
  const qty = d.quantity || 0;
  if (qty <= 0) return { qty: 0, baseQty: 0, revenue: 0 };
  const netQty = qty - (d.returnedQuantity || 0);
  const ratio = netQty / qty;
  const base = d.baseUnitQuantity ?? qty;
  return { qty: netQty, baseQty: base * ratio, revenue: (d.subTotal || 0) * ratio };
}

const lineSelect = {
  productId: true,
  quantity: true,
  returnedQuantity: true,
  baseUnitQuantity: true,
  subTotal: true,
  saleId: true,
};

const saleFilter = (range, from, to, cashRegister) => ({
  ...ACTIVE_SALE_WHERE,
  createdAt: { gte: from, lte: to },
  ...(cashRegister ? { cashRegister } : {}),
});

/** GET /sales/by-product/report?start=YYYY-MM-DD&end=YYYY-MM-DD&cashRegister= */
export const getProductSalesReport = async (req, res) => {
  try {
    const range = parseRange(req.query);
    if (range.error) return res.status(400).json({ error: range.error });
    const { cashRegister } = req.query;

    const [currentLines, previousLines] = await Promise.all([
      prisma.saleDetail.findMany({
        where: { sale: saleFilter(range, range.from, range.to, cashRegister) },
        select: {
          ...lineSelect,
          product: {
            select: {
              id: true,
              code: true,
              name: true,
              cost: true,
              price: true,
              status: true,
              category: { select: { name: true, department: { select: { name: true, icon: true } } } },
              unit: { select: { abbreviation: true } },
              inventory: { select: { trackInventory: true, currentStock: true, minStock: true } },
            },
          },
        },
      }),
      prisma.saleDetail.findMany({
        where: { sale: saleFilter(range, range.prevFrom, range.prevTo, cashRegister) },
        select: lineSelect,
      }),
    ]);

    // ---- Periodo actual por producto ----
    const rows = new Map();
    const saleIds = new Set();
    for (const line of currentLines) {
      const net = netLine(line);
      const p = line.product;
      if (!p) continue;
      saleIds.add(line.saleId);
      const row =
        rows.get(p.id) ||
        { product: p, revenue: 0, units: 0, tickets: new Set() };
      row.revenue += net.revenue;
      row.units += net.baseQty;
      row.tickets.add(line.saleId);
      rows.set(p.id, row);
    }

    // ---- Periodo anterior ----
    const prev = new Map();
    for (const line of previousLines) {
      const net = netLine(line);
      const row = prev.get(line.productId) || { revenue: 0, units: 0 };
      row.revenue += net.revenue;
      row.units += net.baseQty;
      prev.set(line.productId, row);
    }

    const totalRevenue = [...rows.values()].reduce((s, r) => s + r.revenue, 0);
    const totalUnits = [...rows.values()].reduce((s, r) => s + r.units, 0);
    const prevRevenue = [...prev.values()].reduce((s, r) => s + r.revenue, 0);
    const prevUnits = [...prev.values()].reduce((s, r) => s + r.units, 0);

    // ---- Clasificación ABC por ingreso acumulado ----
    const ordered = [...rows.values()].sort((a, b) => b.revenue - a.revenue);
    let cumulative = 0;
    const abc = new Map();
    for (const row of ordered) {
      const before = totalRevenue > 0 ? cumulative / totalRevenue : 0;
      cumulative += row.revenue;
      abc.set(row.product.id, before < 0.8 ? "A" : before < 0.95 ? "B" : "C");
    }

    let knownCostRevenue = 0;
    let marginAmountTotal = 0;
    const products = ordered.map((row) => {
      const p = row.product;
      const cost = p.cost || 0;
      const hasCost = cost > 0;
      const margin = hasCost ? row.revenue - cost * row.units : null;
      if (hasCost) {
        knownCostRevenue += row.revenue;
        marginAmountTotal += margin;
      }
      const tracks = Boolean(p.inventory?.trackInventory);
      const stock = tracks ? p.inventory?.currentStock ?? 0 : null;
      const dailyRate = row.units / range.days;
      const prevRow = prev.get(p.id);
      return {
        id: p.id,
        code: p.code,
        name: p.name,
        category: p.category?.name || NO_CATEGORY,
        department: p.category?.department?.name || NO_DEPARTMENT,
        departmentIcon: p.category?.department?.icon || null,
        unit: p.unit?.abbreviation || "u",
        revenue: round(row.revenue),
        units: round(row.units),
        tickets: row.tickets.size,
        avgPrice: round(row.units > 0 ? row.revenue / row.units : 0),
        cost: hasCost ? round(cost) : null,
        margin: margin === null ? null : round(margin),
        marginPct: margin !== null && row.revenue > 0 ? round((margin / row.revenue) * 100) : null,
        sharePct: totalRevenue > 0 ? round((row.revenue / totalRevenue) * 100) : 0,
        abc: abc.get(p.id),
        prevRevenue: round(prevRow?.revenue || 0),
        prevUnits: round(prevRow?.units || 0),
        stock,
        minStock: tracks ? p.inventory?.minStock ?? 0 : null,
        // Días que alcanza el inventario al ritmo de venta del periodo.
        daysOfCover: tracks && dailyRate > 0 ? round(stock / dailyRate) : null,
      };
    });

    // ---- Con inventario y sin ventas en el periodo ----
    const soldIds = new Set(rows.keys());
    const stockedProducts = await prisma.product.findMany({
      where: {
        OR: [{ status: null }, { status: { not: 0 } }],
        inventory: { is: { trackInventory: true, currentStock: { gt: 0 } } },
      },
      select: {
        id: true,
        code: true,
        name: true,
        cost: true,
        category: { select: { name: true, department: { select: { name: true, icon: true } } } },
        inventory: { select: { currentStock: true } },
      },
    });
    const idle = stockedProducts.filter((p) => !soldIds.has(p.id));
    const lastSales = idle.length
      ? await prisma.saleDetail.groupBy({
          by: ["productId"],
          where: { productId: { in: idle.map((p) => p.id) }, sale: { ...ACTIVE_SALE_WHERE } },
          _max: { createdAt: true },
        })
      : [];
    const lastSaleById = new Map(lastSales.map((r) => [r.productId, r._max.createdAt]));
    const noMovement = idle
      .map((p) => ({
        id: p.id,
        code: p.code,
        name: p.name,
        category: p.category?.name || NO_CATEGORY,
        department: p.category?.department?.name || NO_DEPARTMENT,
        stock: p.inventory?.currentStock ?? 0,
        tiedCapital: round((p.inventory?.currentStock ?? 0) * (p.cost || 0)),
        lastSale: lastSaleById.get(p.id) || null,
      }))
      .sort((a, b) => b.tiedCapital - a.tiedCapital || b.stock - a.stock)
      .slice(0, 100);

    res.json({
      period: {
        start: range.start,
        end: range.end,
        days: range.days,
        prevStart: toYmd(range.prevFrom),
        prevEnd: toYmd(range.prevTo),
      },
      totals: {
        revenue: round(totalRevenue),
        units: round(totalUnits),
        tickets: saleIds.size,
        products: products.length,
        prevRevenue: round(prevRevenue),
        prevUnits: round(prevUnits),
        marginAmount: round(marginAmountTotal),
        marginPct: knownCostRevenue > 0 ? round((marginAmountTotal / knownCostRevenue) * 100) : null,
        // % de la venta cuyos productos tienen costo registrado.
        costCoveragePct: totalRevenue > 0 ? Math.round((knownCostRevenue / totalRevenue) * 100) : 0,
        classACount: products.filter((p) => p.abc === "A").length,
      },
      products,
      noMovement,
    });
  } catch (error) {
    console.error("Error en reporte de ventas por producto:", error);
    res.status(500).json({ error: "Error al generar el reporte de ventas por producto" });
  }
};

/** GET /sales/by-product/detail?productId=&start=&end=&cashRegister= */
export const getProductSalesDetail = async (req, res) => {
  try {
    const range = parseRange(req.query);
    if (range.error) return res.status(400).json({ error: range.error });
    const productId = parseInt(req.query.productId, 10);
    if (!Number.isInteger(productId)) return res.status(400).json({ error: "productId inválido." });
    const { cashRegister } = req.query;

    const lines = await prisma.saleDetail.findMany({
      where: { productId, sale: saleFilter(range, range.from, range.to, cashRegister) },
      select: {
        ...lineSelect,
        sale: { select: { createdAt: true, clientName: true } },
      },
    });

    // Serie: diaria hasta 45 días; semanal (bloques de 7 días) si el rango es mayor.
    const bucketDays = range.days > 45 ? 7 : 1;
    const bucketCount = Math.ceil(range.days / bucketDays);
    const startMidnight = new Date(`${range.start}T00:00:00.000`).getTime();
    const series = Array.from({ length: bucketCount }, (_, i) => ({
      date: toYmd(new Date(startMidnight + i * bucketDays * DAY_MS)),
      units: 0,
      revenue: 0,
    }));

    const clients = new Map();
    for (const line of lines) {
      const net = netLine(line);
      const dayIndex = Math.floor((new Date(line.sale.createdAt).getTime() - startMidnight) / DAY_MS);
      const bucket = Math.min(Math.max(Math.floor(dayIndex / bucketDays), 0), bucketCount - 1);
      series[bucket].units += net.baseQty;
      series[bucket].revenue += net.revenue;

      const name = String(line.sale.clientName ?? "").trim();
      const normalized = name
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase();
      if (name && normalized !== "publico en general" && normalized !== "cliente general") {
        const row = clients.get(name) || { name, units: 0, revenue: 0 };
        row.units += net.baseQty;
        row.revenue += net.revenue;
        clients.set(name, row);
      }
    }

    res.json({
      bucketDays,
      series: series.map((s) => ({ date: s.date, units: round(s.units), revenue: round(s.revenue) })),
      topClients: [...clients.values()]
        .sort((a, b) => b.revenue - a.revenue)
        .slice(0, 5)
        .map((c) => ({ name: c.name, units: round(c.units), revenue: round(c.revenue) })),
    });
  } catch (error) {
    console.error("Error en detalle de ventas por producto:", error);
    res.status(500).json({ error: "Error al obtener el detalle del producto" });
  }
};
