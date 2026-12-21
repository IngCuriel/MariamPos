import prisma from "../utils/prisma.js";
import { findCurrentOpenShift, ACTIVE_SALE_WHERE } from "../utils/shifts.js";
import {
  paymentBreakdown,
  buildMixedPaymentMethod,
  isGeneralPublicName,
  PAYMENT_METHOD_TRANSFER,
  PAYMENT_METHOD_WALLET,
} from "../utils/paymentMethods.js";
import { markPendingSalePaid } from "./pendingSalesController.js";

/**
 * Computes the base-unit quantity for a sale detail line.
 *
 * When the line comes from a product presentation (e.g. a "Bulto" that
 * contains 20 kg), the quantity must be expressed in the product's base unit
 * so inventory can later be moved in base units on returns/cancellations.
 *
 * The presentation multiplier (units contained per presentation) is read from
 * the detail payload. The following field names are accepted, in order:
 * `baseUnitQuantity` (already computed by the client), `presentationQuantity`,
 * or `presentationUnits`.
 *
 * - If `baseUnitQuantity` is provided and valid, it is used as-is.
 * - Else if a presentation multiplier > 1 is provided: quantity * multiplier.
 * - Otherwise (simple product / historical sale): falls back to quantity.
 *
 * @param {object} detail - The incoming sale detail payload.
 * @returns {number} The quantity expressed in the product's base unit.
 */
export const computeBaseUnitQuantity = (detail) => {
  const quantity = Number(detail?.quantity) || 0;

  const explicitBase = Number(detail?.baseUnitQuantity);
  if (Number.isFinite(explicitBase) && explicitBase > 0) {
    return explicitBase;
  }

  const multiplier = Number(
    detail?.presentationQuantity ?? detail?.presentationUnits
  );
  if (Number.isFinite(multiplier) && multiplier > 1) {
    return quantity * multiplier;
  }

  // Simple product or historical sale without presentation data.
  return quantity;
};

export const getSales = async (req, res) => {
  const sales = await prisma.sale.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      details: {
        include: {
          product: {
            include: {
              category:true
            }
          }, // ✅ traer información del producto
        },
      },
    },
  });
  res.json(sales);
};

export const getSalesById = async (req, res) => {
  const { id } = req.params;
  const sale = await prisma.sale.findUnique({
    where: { id: parseInt(id) },
    include: {
      details: {
        include: {
          product: true, // ✅ traer información del producto
        },
      },
    },
  });
  res.json(sale);
};

export const createSales = async (req, res) => {
  try {
    const { folio, status, total, branch, cashRegister, paymentMethod, clientName, createdBy, amountReceived, paymentReference, details,
      origin, sourceCashRegister, onlineOrderId, pendingSaleId, paidBy } =
      req.body;

    if (!details || details.length === 0) {
      return res
        .status(400)
        .json({ error: "Debe incluir al menos un detalle de venta" });
    }

    // Buscar turno activo para esta caja (si existe)
    let shiftId = null;
    if (branch && cashRegister) {
      // Mismo criterio que la pantalla de turno y las devoluciones: el turno
      // abierto más reciente (ver utils/shifts.js).
      const activeShift = await findCurrentOpenShift(prisma, branch, cashRegister);
      if (activeShift) {
        shiftId = activeShift.id;
      }
    }

    // Cobro atómico: la Sale y el marcado del folio como PAID se realizan en una
    // única transacción. Si la creación de la Sale falla, la transacción revierte
    // completa: no queda Sale huérfana y la PendingSale permanece PENDING (Req 4.5).
    const result = await prisma.$transaction(async (tx) => {
      const sale = await tx.sale.create({
        data: {
          folio,
          status,
          total,
          branch,
          cashRegister,
          paymentMethod,
          clientName,
          createdBy: createdBy?.trim() || null, // Cajero que registró la venta
          amountReceived: amountReceived != null ? Number(amountReceived) : null, // Monto recibido (efectivo)
          paymentReference: paymentReference?.trim() || null, // Folio/ref comprobante (tarjeta)
          shiftId, // Asociar venta al turno activo si existe
          origin: origin || "DIRECT", // Origen de la venta (Req 9.2)
          sourceCashRegister: sourceCashRegister || null, // Caja de origen del folio cuando origin = PENDING_SALE (Req 9.4)
          onlineOrderId: onlineOrderId || null, // Referencia opcional para pedidos en línea (Req 9.5)
          details: {
            create: details.map((d) => ({
              productId: d.productId,
              quantity: d.quantity,
              price: d.price,
              productName: d.productName,
              subTotal: d.subTotal,
              unitAbbrev: d.unitAbbrev || null, // Unidad congelada al momento de la venta
              baseUnitQuantity: computeBaseUnitQuantity(d), // Cantidad en unidad base (para devoluciones/cancelaciones)
            })),
          },
        },
        include: {
          details: {
            include: { product: true }, // Para mostrar info del producto
          },
        },
      });

      // Si la venta proviene de un folio pendiente, marcarlo como PAID dentro de
      // la misma transacción vinculándolo a la Sale creada (Req 1.3, 4.1, 4.2, 4.3).
      if (pendingSaleId) {
        await markPendingSalePaid(
          pendingSaleId,
          { saleId: sale.id, paidCashRegister: cashRegister, paidBy },
          tx
        );
      }

      return sale;
    });

    res.status(201).json(result);
  } catch (error) {
    console.error("Error al registrar la venta:", error);
    // Los errores esperados de markPendingSalePaid traen statusCode (404/409);
    // se respeta ese código (p.ej. 409 ante un intento de doble cobro de un folio
    // ya PAID) en lugar de un 500 genérico.
    if ([400, 404, 409].includes(error.statusCode)) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    res.status(500).json({ error: "Error al registrar la venta" });
  }
};

// Métodos simples admitidos para la corrección de pago. Los textos coinciden
// con los que `cashRegisterController` reconoce al recalcular los totales del
// turno (efectivo / tarjeta / transferencia), de modo que el corte cuadre sin
// lógica adicional.
const SIMPLE_PAYMENT_METHODS = {
  efectivo: "Efectivo",
  tarjeta: "Tarjeta",
  transferencia: PAYMENT_METHOD_TRANSFER,
  monedero: PAYMENT_METHOD_WALLET,
  regalo: "Regalo",
};

/**
 * Corrige el método de pago de una venta.
 *
 * Caso de uso: la venta se cobró con un método pero quedó registrada con otro.
 * Como los totales del turno se RECALCULAN desde `shift.sales`
 * (getShiftSummary/closeShift), basta con actualizar `Sale.paymentMethod`.
 *
 * Body: { paymentMethod, paymentReference?, mixedParts?, clientName? }
 * Reglas:
 * - La venta debe existir (404) y no estar "Cancelada" (409).
 * - Su turno debe estar OPEN (409), para no alterar un corte ya hecho.
 * - No aplica a ventas con crédito (409): cambiar el método descuadraría el fiado.
 * - Método: efectivo | tarjeta | transferencia | monedero | regalo | mixto (400).
 * - Mixto: `mixedParts` { cash, card, transfer, wallet } ≥ 0 que sumen el total.
 * - Regalo: requiere un cliente distinto de "Público en General" (de `clientName`
 *   o el que ya tenga la venta); se guarda en la venta.
 * - `paymentReference` es opcional (solo para métodos sin efectivo).
 */
export const updateSalePaymentMethod = async (req, res) => {
  try {
    const saleId = parseInt(req.params.id, 10);
    const { paymentMethod, paymentReference, mixedParts, clientName } = req.body ?? {};

    if (!Number.isInteger(saleId)) {
      return res.status(400).json({ error: "Id de venta inválido" });
    }

    const key = String(paymentMethod || "").trim().toLowerCase();
    if (key !== "mixto" && !SIMPLE_PAYMENT_METHODS[key]) {
      return res.status(400).json({
        error:
          "Método de pago inválido. Usa efectivo, tarjeta, transferencia, monedero, mixto o regalo.",
      });
    }

    const reference = String(paymentReference ?? "").trim();

    // El monedero se cobra en la tienda online al vender (escaneo + NIP): no se
    // puede asignar después, porque no habría un cobro real detrás.
    const walletRequested =
      key === "monedero" || (key === "mixto" && Number(mixedParts?.wallet) > 0);
    if (walletRequested) {
      return res.status(400).json({
        error: "El monedero se cobra al vender; no se puede asignar al corregir el método de pago.",
        field: "paymentMethod",
      });
    }

    const sale = await prisma.sale.findUnique({
      where: { id: saleId },
      include: { shift: true, credit: true },
    });

    if (!sale) {
      return res.status(404).json({ error: "Venta no encontrada" });
    }

    if (sale.status === "Cancelada") {
      return res
        .status(409)
        .json({ error: "No se puede modificar una venta cancelada" });
    }

    // Solo turnos abiertos: cambiar el método reacomoda el corte del turno.
    if (!sale.shift || sale.shift.status !== "OPEN") {
      return res.status(409).json({
        error:
          "Solo se puede corregir el método de pago de ventas de un turno abierto.",
      });
    }

    // Una venta cobrada con monedero ya descontó saldo en la tienda online: para
    // corregirla hay que cancelarla (eso devuelve el saldo al monedero).
    if (/WAL-\d{6,}/i.test(sale.paymentReference || "")) {
      return res.status(409).json({
        error:
          "Esta venta se cobró con monedero electrónico. Cancélala para devolver el saldo; no se puede cambiar su método de pago.",
        code: "WALLET_SALE",
      });
    }

    if (sale.credit) {
      return res.status(409).json({
        error:
          "Esta venta tiene un crédito (fiado) registrado; no se puede cambiar su método de pago.",
      });
    }

    const total = sale.total || 0;
    let newMethod;
    if (key === "mixto") {
      const parts = {
        cash: Number(mixedParts?.cash) || 0,
        card: Number(mixedParts?.card) || 0,
        transfer: Number(mixedParts?.transfer) || 0,
        wallet: Number(mixedParts?.wallet) || 0,
      };
      const values = Object.values(parts);
      if (values.some((v) => !Number.isFinite(v) || v < 0)) {
        return res.status(400).json({ error: "Los montos del pago mixto no pueden ser negativos." });
      }
      const sum = values.reduce((acc, v) => acc + v, 0);
      if (values.filter((v) => v > 0).length === 0 || Math.abs(sum - total) > 0.01) {
        return res.status(400).json({
          error: `Los montos del pago mixto deben sumar el total de la venta ($${total.toFixed(2)}).`,
        });
      }
      newMethod = buildMixedPaymentMethod(parts);
    } else {
      newMethod = SIMPLE_PAYMENT_METHODS[key];
    }

    // Regalo: debe quedar ligado a un cliente identificado.
    const requestedClient = String(clientName ?? "").trim();
    const finalClientName = requestedClient || sale.clientName || "";
    if (key === "regalo" && isGeneralPublicName(finalClientName)) {
      return res.status(400).json({
        error: "Para registrar un regalo selecciona un cliente distinto de Público en General.",
        field: "clientName",
      });
    }

    const keepsReference = key !== "efectivo" && key !== "regalo";
    const updated = await prisma.sale.update({
      where: { id: saleId },
      data: {
        paymentMethod: newMethod,
        // Efectivo/regalo no llevan referencia; los demás, la capturada (opcional).
        paymentReference: keepsReference && reference ? reference : null,
        // El total ya no se cobró con el método anterior: recibido = total, sin cambio.
        amountReceived: total,
        ...(requestedClient ? { clientName: requestedClient } : {}),
      },
      include: { details: { include: { product: true } } },
    });

    return res.status(200).json(updated);
  } catch (error) {
    console.error("Error al corregir el método de pago:", error);
    return res
      .status(500)
      .json({ error: "Error al corregir el método de pago" });
  }
};

export const getSalesByDateRange = async (req, res) => {
  try {
    const { startDate, endDate, cashRegister } = req.query;
    console.log('startDate, endDate, cashRegister',startDate, endDate, cashRegister);
    if (!startDate || !endDate) {
      return res
        .status(400)
        .json({ message: "Debe proporcionar startDate y endDate" });
    }

    // Ajustar el rango completo del día
    const start = new Date(`${startDate}T00:00:00.000`);
    const end = new Date(`${endDate}T23:59:59.999`);
    console.log("start", start, "end", end);

    // Validar fechas
    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      return res.status(400).json({ message: "Fechas inválidas" });
    } 

    const where = {
      createdAt: {
        gte: start, // mayor o igual que startDate
        lte: end, // menor o igual que endDate
      },
    };

    // Agregar filtro de caja si se especifica
    if (cashRegister) {
      where.cashRegister = cashRegister;
    }

    const sales = await prisma.sale.findMany({
      where,
      orderBy: {
        createdAt: "desc",
      },
      include: {
        details: {
          include: { product: true }, // Para mostrar info del producto
        },
        shift: {
          select: {
            id: true,
            shiftNumber: true,
          },
        },
        // Datos de la cancelación (motivo, quién y qué pasó con el dinero) para el ticket.
        cancellation: true,
      },
    });

    res.json(sales);
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({ message: "Error al obtener ventas por rango de fechas" });
  }
};

//Reportes
//Devuelve totales generales
export const getSalesSummary = async (req, res) => {
  const { range, start, end, cashRegister } = req.query;
  let where = {};
  const now = new Date();

  if (range === "day") {
    const startDay = new Date();
    startDay.setHours(0, 0, 0, 0);
    const endDay = new Date();
    endDay.setHours(23, 59, 59, 999);
    where = { createdAt: { gte: startDay, lte: endDay } };
  } else if (range === "week") {
    const startWeek = new Date();
    startWeek.setDate(now.getDate() - 7);
    where = { createdAt: { gte: startWeek } };
  } else if (range === "month") {
    const startMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    where = { createdAt: { gte: startMonth } };
  } else if (start && end) {
    // Ajustar el rango completo del día para fechas personalizadas
    // Formato esperado: YYYY-MM-DD
    const startDate = new Date(`${start}T00:00:00.000`);
    const endDate = new Date(`${end}T23:59:59.999`);
    where = { createdAt: { gte: startDate, lte: endDate } };
  }

  // Agregar filtro de caja si se especifica
  if (cashRegister) {
    where.cashRegister = cashRegister;
  }

  // Excluir ventas canceladas del resumen (Req 8.4)
  Object.assign(where, ACTIVE_SALE_WHERE);

  try {
    // Conteo: solo ventas no canceladas
    const totalVentas = await prisma.sale.count({ where });

    // Ingreso neto: sumar netSubTotal por renglón sobre las ventas no
    // canceladas, en lugar de Sale.total (que no refleja devoluciones
    // parciales). netSubTotal = subTotal * ((quantity - returnedQuantity)/quantity)
    // (Req 8.5, 8.6)
    const sales = await prisma.sale.findMany({
      where,
      include: { details: true },
    });

    let totalDinero = 0;
    sales.forEach((sale) => {
      sale.details.forEach((detail) => {
        const quantity = detail.quantity || 0;
        if (quantity > 0) {
          const netQuantity = quantity - (detail.returnedQuantity || 0);
          totalDinero += detail.subTotal * (netQuantity / quantity);
        }
      });
    });

    res.json({
      totalVentas,
      totalDinero,
    });
  } catch (error) {
    res.status(500).json({ error: "Error al obtener resumen de ventas" });
  }
};

//Mostrar ventas por día o semana
export const getDailySales = async (req, res) => {
  try {
    const { range, start, end, cashRegister } = req.query;

    const now = new Date();
    let where = {};

    if (range === "day") {
      const startDay = new Date();
      startDay.setHours(0, 0, 0, 0);
      const endDay = new Date();
      endDay.setHours(23, 59, 59, 999);
      where = { createdAt: { gte: startDay, lte: endDay } };
    } else if (range === "week") {
      const startWeek = new Date();
      startWeek.setDate(now.getDate() - 7);
      where = { createdAt: { gte: startWeek } };
    } else if (range === "month") {
      const startMonth = new Date(now.getFullYear(), now.getMonth(), 1);
      where = { createdAt: { gte: startMonth } };
    } else if (start && end) {
      // Ajustar el rango completo del día para fechas personalizadas
      // Formato esperado: YYYY-MM-DD
      const startDate = new Date(`${start}T00:00:00.000`);
      const endDate = new Date(`${end}T23:59:59.999`);
      where = { createdAt: { gte: startDate, lte: endDate } };
    }
    
    // Agregar filtro de caja si se especifica
    if (cashRegister) {
      where.cashRegister = cashRegister;
    }

    // Excluir ventas canceladas del reporte diario (Req 8.4).
    // En Prisma, `status: { not: "Cancelada" }` conserva las ventas con
    // status null o "Pagado" (equivalente a `status IS NULL OR status <> 'Cancelada'`).
    Object.assign(where, ACTIVE_SALE_WHERE);

    // Se reemplaza el $queryRaw (que sumaba Sale.total y no reflejaba
    // devoluciones parciales) por findMany + agrupación en JS, para calcular
    // el ingreso neto por renglón igual que getSalesSummary (Req 8.5, 8.6).
    // netSubTotal = subTotal * ((quantity - returnedQuantity)/quantity),
    // 0 cuando quantity es 0.
    const sales = await prisma.sale.findMany({
      where,
      include: { details: true },
    });

    const result = sales.reduce((acc, sale) => {
      const dateOnly = new Date(sale.createdAt).toLocaleDateString('en-CA'); // 'YYYY-MM-DD'

      let netTotal = 0;
      sale.details.forEach((detail) => {
        const quantity = detail.quantity || 0;
        if (quantity > 0) {
          const netQuantity = quantity - (detail.returnedQuantity || 0);
          netTotal += detail.subTotal * (netQuantity / quantity);
        }
      });

      const existing = acc.find(r => r.date === dateOnly);
      if (existing) {
        existing.total += netTotal;
      } else {
        acc.push({ date: dateOnly, total: netTotal });
      }
      return acc;
    }, []);

    // Mantener el orden descendente por fecha (como el ORDER BY date DESC original)
    result.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

   res.json(result);
   } catch (error) {
    console.error("Error al obtener ventas diarias:", error);
    res.status(500).json({ error: "Error al obtener ventas diarias" });
  }
};

export const getTopProducts = async (req, res) => {
  try {
    const { range, start, end, cashRegister } = req.query;
    let where = {};
    const now = new Date();
  
    if (range === "day") {
      const startDay = new Date();
      startDay.setHours(0, 0, 0, 0);
      const endDay = new Date();
      endDay.setHours(23, 59, 59, 999);
      where = { createdAt: { gte: startDay, lte: endDay } };
    } else if (range === "week") {
      const startWeek = new Date();
      startWeek.setDate(now.getDate() - 7);
      where = { createdAt: { gte: startWeek } };
    } else if (range === "month") {
      const startMonth = new Date(now.getFullYear(), now.getMonth(), 1);
      where = { createdAt: { gte: startMonth } };
    } else if (start && end) {
      // Ajustar el rango completo del día para fechas personalizadas
      // Formato esperado: YYYY-MM-DD
      const startDate = new Date(`${start}T00:00:00.000`);
      const endDate = new Date(`${end}T23:59:59.999`);
      where = { createdAt: { gte: startDate, lte: endDate } };
    }
    
    // Construir el where para los detalles de venta
    const detailWhere = { ...where };

    // Filtrar por la venta asociada: excluir ventas canceladas (Req 8.3)
    // y aplicar el filtro de caja si se especifica.
    detailWhere.sale = {
      ...ACTIVE_SALE_WHERE,
      ...(cashRegister ? { cashRegister } : {}),
    };

    // Obtener todos los detalles de venta (incluye el código del producto)
    const allDetails = await prisma.saleDetail.findMany({
      where: detailWhere,
      select: {
        productName: true,
        quantity: true,
        returnedQuantity: true,
        product: { select: { code: true } },
      },
    });

    // Agrupar productos, normalizando productos no registrados
    const productMap = new Map();

    allDetails.forEach((detail) => {
      let normalizedName = detail.productName || 'Sin nombre';
      let code = detail.product?.code || null;

      // Normalizar productos no registrados (que empiezan con "Producto no registrado")
      // Pueden tener variaciones como "Producto no registrado 1", "Producto no registrado 2", etc.
      if (normalizedName.toLowerCase().startsWith('producto no registrado')) {
        normalizedName = 'Producto no registrado';
        code = null;
      }

      // Cantidad neta: descontar lo ya devuelto por renglón (Req 8.5)
      const netQuantity = (detail.quantity || 0) - (detail.returnedQuantity || 0);

      const existing = productMap.get(normalizedName);
      if (existing) {
        existing.quantity += netQuantity;
        // Conservar el primer código conocido.
        if (!existing.code && code) existing.code = code;
      } else {
        productMap.set(normalizedName, { code, quantity: netQuantity });
      }
    });

    // Convertir a array y ordenar por cantidad descendente
    const topProducts = Array.from(productMap.entries())
      .map(([productName, info]) => ({
        productName,
        code: info.code,
        _sum: { quantity: info.quantity },
      }))
      .sort((a, b) => b._sum.quantity - a._sum.quantity)
      .slice(0, 10);

    res.json(topProducts);
  } catch (error) {
    res.status(500).json({ error: "Error al obtener productos más vendidos" });
  }
};


export const getSalesByPaymentMethod = async (req, res) => {
  try {
    const { range, start, end, cashRegister } = req.query;
    let where = {};
    const now = new Date();
  
    if (range === "day") {
      const startDay = new Date();
      startDay.setHours(0, 0, 0, 0);
      const endDay = new Date();
      endDay.setHours(23, 59, 59, 999);
      where = { createdAt: { gte: startDay, lte: endDay } };
    } else if (range === "week") {
      const startWeek = new Date();
      startWeek.setDate(now.getDate() - 7);
      where = { createdAt: { gte: startWeek } };
    } else if (range === "month") {
      const startMonth = new Date(now.getFullYear(), now.getMonth(), 1);
      where = { createdAt: { gte: startMonth } };
    } else if (start && end) {
      // Ajustar el rango completo del día para fechas personalizadas
      // Formato esperado: YYYY-MM-DD
      const startDate = new Date(`${start}T00:00:00.000`);
      const endDate = new Date(`${end}T23:59:59.999`);
      where = { createdAt: { gte: startDate, lte: endDate } };
    }

    // Agregar filtro de caja si se especifica
    if (cashRegister) {
      where.cashRegister = cashRegister;
    }

    // Excluir ventas canceladas por consistencia del ingreso neto (Req 8.6)
    Object.assign(where, ACTIVE_SALE_WHERE);

    // Obtener todas las ventas para poder agrupar los mixtos manualmente
    const sales = await prisma.sale.findMany({
      where,
      select: {
        paymentMethod: true,
        total: true
      }
    });

    // Agrupar por método; los pagos mixtos se reparten entre sus partes
    // (efectivo / tarjeta / transferencia).
    const methodMap = new Map();
    const addToMethod = (name, amount) => {
      if (amount <= 0) return;
      const current = methodMap.get(name) || { paymentMethod: name, _sum: { total: 0 } };
      current._sum.total += amount;
      methodMap.set(name, current);
    };

    sales.forEach((sale) => {
      const b = paymentBreakdown(sale.paymentMethod, sale.total);
      addToMethod("Efectivo", b.cash);
      addToMethod("Tarjeta", b.card);
      addToMethod(PAYMENT_METHOD_TRANSFER, b.transfer);
      addToMethod(PAYMENT_METHOD_WALLET, b.wallet);
      addToMethod("Regalo", b.gift);
      // Métodos no reconocidos: se conservan con su texto original.
      if (b.other > 0) addToMethod(sale.paymentMethod || "Sin método", b.other);
    });

    // Convertir a array y ordenar por total descendente
    const salesByMethod = Array.from(methodMap.values()).sort((a, b) => b._sum.total - a._sum.total);
    
    res.json(salesByMethod);
  } catch (error) {
    console.error("Error al obtener ventas por método de pago:", error);
    res.status(500).json({ error: 'Error al obtener ventas por método de pago' });
  }
};

// Ventas por categoría/departamento
export const getSalesByCategory = async (req, res) => {
  try {
    const { range, start, end, cashRegister } = req.query;
    let where = {};
    const now = new Date();
  
    if (range === "day") {
      const startDay = new Date();
      startDay.setHours(0, 0, 0, 0);
      const endDay = new Date();
      endDay.setHours(23, 59, 59, 999);
      where = { createdAt: { gte: startDay, lte: endDay } };
    } else if (range === "week") {
      const startWeek = new Date();
      startWeek.setDate(now.getDate() - 7);
      where = { createdAt: { gte: startWeek } };
    } else if (range === "month") {
      const startMonth = new Date(now.getFullYear(), now.getMonth(), 1);
      where = { createdAt: { gte: startMonth } };
    } else if (start && end) {
      // Ajustar el rango completo del día para fechas personalizadas
      // Formato esperado: YYYY-MM-DD
      const startDate = new Date(`${start}T00:00:00.000`);
      const endDate = new Date(`${end}T23:59:59.999`);
      where = { createdAt: { gte: startDate, lte: endDate } };
    }

    // Agregar filtro de caja si se especifica
    if (cashRegister) {
      where.cashRegister = cashRegister;
    }

    // Excluir ventas canceladas (Req 8.1)
    Object.assign(where, ACTIVE_SALE_WHERE);

    const sales = await prisma.sale.findMany({
      where,
      include: {
        details: {
          include: {
            product: {
              include: {
                category: true
              }
            }
          }
        }
      }
    });

    // Agrupar por categoría usando cantidad neta y subtotal neto por renglón.
    // netSubTotal = subTotal * ((quantity - returnedQuantity)/quantity) (Req 8.5)
    const categoryMap = new Map();
    sales.forEach(sale => {
      sale.details.forEach(detail => {
        const categoryName = detail.product?.category?.name || 'Sin categoría';
        const quantity = detail.quantity || 0;
        const netQuantity = quantity - (detail.returnedQuantity || 0);
        const netSubTotal = quantity > 0 ? detail.subTotal * (netQuantity / quantity) : 0;
        const current = categoryMap.get(categoryName) || { categoryName, total: 0, quantity: 0 };
        current.total += netSubTotal;
        current.quantity += netQuantity;
        categoryMap.set(categoryName, current);
      });
    });

    const result = Array.from(categoryMap.values()).sort((a, b) => b.total - a.total);
    res.json(result);
  } catch (error) {
    console.error("Error al obtener ventas por categoría:", error);
    res.status(500).json({ error: 'Error al obtener ventas por categoría' });
  }
};

// ============================================================
// 📌 PRODUCTOS MÁS VENDIDOS AGRUPADOS POR CATEGORÍA
// Devuelve, por categoría, su total neto y los productos top (cantidad + total)
// dentro de esa categoría. Respeta rango de fechas, caja, cancelaciones y
// devoluciones (igual que getSalesByCategory).
// ============================================================
export const getTopProductsByCategory = async (req, res) => {
  try {
    const { range, start, end, cashRegister } = req.query;
    let where = {};
    const now = new Date();

    if (range === "day") {
      const startDay = new Date();
      startDay.setHours(0, 0, 0, 0);
      const endDay = new Date();
      endDay.setHours(23, 59, 59, 999);
      where = { createdAt: { gte: startDay, lte: endDay } };
    } else if (range === "week") {
      const startWeek = new Date();
      startWeek.setDate(now.getDate() - 7);
      where = { createdAt: { gte: startWeek } };
    } else if (range === "month") {
      const startMonth = new Date(now.getFullYear(), now.getMonth(), 1);
      where = { createdAt: { gte: startMonth } };
    } else if (start && end) {
      const startDate = new Date(`${start}T00:00:00.000`);
      const endDate = new Date(`${end}T23:59:59.999`);
      where = { createdAt: { gte: startDate, lte: endDate } };
    }

    if (cashRegister) {
      where.cashRegister = cashRegister;
    }
    Object.assign(where, ACTIVE_SALE_WHERE);

    const sales = await prisma.sale.findMany({
      where,
      include: {
        details: {
          include: {
            product: { include: { category: true } },
          },
        },
      },
    });

    // categoría -> { categoryName, total, quantity, products: Map<name, {quantity,total}> }
    const categoryMap = new Map();

    sales.forEach((sale) => {
      sale.details.forEach((detail) => {
        const categoryName = detail.product?.category?.name || "Sin categoría";
        const productName = detail.productName || detail.product?.name || "Sin nombre";
        const quantity = detail.quantity || 0;
        const netQuantity = quantity - (detail.returnedQuantity || 0);
        const netSubTotal = quantity > 0 ? detail.subTotal * (netQuantity / quantity) : 0;

        if (!categoryMap.has(categoryName)) {
          categoryMap.set(categoryName, {
            categoryName,
            total: 0,
            quantity: 0,
            products: new Map(),
          });
        }
        const cat = categoryMap.get(categoryName);
        cat.total += netSubTotal;
        cat.quantity += netQuantity;

        const prod = cat.products.get(productName) || { productName, quantity: 0, total: 0 };
        prod.quantity += netQuantity;
        prod.total += netSubTotal;
        cat.products.set(productName, prod);
      });
    });

    // Convertir a arrays: categorías ordenadas por total; productos top 5 por categoría.
    const result = Array.from(categoryMap.values())
      .map((cat) => ({
        categoryName: cat.categoryName,
        total: cat.total,
        quantity: cat.quantity,
        products: Array.from(cat.products.values())
          .sort((a, b) => b.quantity - a.quantity)
          .slice(0, 5),
      }))
      .sort((a, b) => b.total - a.total);

    res.json(result);
  } catch (error) {
    console.error("Error al obtener productos más vendidos por categoría:", error);
    res.status(500).json({ error: "Error al obtener productos por categoría" });
  }
};

// Ventas por departamento (agrupa las categorías de cada departamento)
export const getSalesByDepartment = async (req, res) => {
  try {
    const { range, start, end, cashRegister } = req.query;
    let where = {};
    const now = new Date();

    if (range === "day") {
      const startDay = new Date();
      startDay.setHours(0, 0, 0, 0);
      const endDay = new Date();
      endDay.setHours(23, 59, 59, 999);
      where = { createdAt: { gte: startDay, lte: endDay } };
    } else if (range === "week") {
      const startWeek = new Date();
      startWeek.setDate(now.getDate() - 7);
      where = { createdAt: { gte: startWeek } };
    } else if (range === "month") {
      const startMonth = new Date(now.getFullYear(), now.getMonth(), 1);
      where = { createdAt: { gte: startMonth } };
    } else if (start && end) {
      // Formato esperado: YYYY-MM-DD
      const startDate = new Date(`${start}T00:00:00.000`);
      const endDate = new Date(`${end}T23:59:59.999`);
      where = { createdAt: { gte: startDate, lte: endDate } };
    }

    if (cashRegister) {
      where.cashRegister = cashRegister;
    }

    // Excluir ventas canceladas (Req 8.2)
    Object.assign(where, ACTIVE_SALE_WHERE);

    const sales = await prisma.sale.findMany({
      where,
      include: {
        details: {
          include: {
            product: {
              include: {
                category: {
                  include: { department: true },
                },
              },
            },
          },
        },
      },
    });

    // Agrupar por departamento (usando la categoría del producto).
    // Los productos cuya categoría no tiene departamento caen en "Sin departamento".
    const deptMap = new Map();
    let granTotal = 0;

    sales.forEach((sale) => {
      sale.details.forEach((detail) => {
        const dept = detail.product?.category?.department;
        const key = dept?.id || "__none__";
        const name = dept?.name || "Sin departamento";
        const icon = dept?.icon || null;

        // Cantidad neta y subtotal neto por renglón (Req 8.5)
        const quantity = detail.quantity || 0;
        const netQuantity = quantity - (detail.returnedQuantity || 0);
        const netSubTotal = quantity > 0 ? detail.subTotal * (netQuantity / quantity) : 0;

        const current =
          deptMap.get(key) || {
            departmentId: dept?.id || null,
            departmentName: name,
            icon,
            total: 0,
            quantity: 0,
            items: 0,
          };
        current.total += netSubTotal;
        current.quantity += netQuantity;
        current.items += 1;
        deptMap.set(key, current);

        granTotal += netSubTotal;
      });
    });

    // Calcular porcentaje de participación de cada departamento sobre el total.
    const result = Array.from(deptMap.values())
      .map((d) => ({
        ...d,
        percentage: granTotal > 0 ? (d.total / granTotal) * 100 : 0,
      }))
      .sort((a, b) => b.total - a.total);

    res.json({ total: granTotal, departments: result });
  } catch (error) {
    console.error("Error al obtener ventas por departamento:", error);
    res.status(500).json({ error: "Error al obtener ventas por departamento" });
  }
};

// Ventas por cliente
export const getSalesByClient = async (req, res) => {
  try {
    const { range, start, end, cashRegister } = req.query;
    let where = {};
    const now = new Date();
  
    if (range === "day") {
      const startDay = new Date();
      startDay.setHours(0, 0, 0, 0);
      const endDay = new Date();
      endDay.setHours(23, 59, 59, 999);
      where = { createdAt: { gte: startDay, lte: endDay } };
    } else if (range === "week") {
      const startWeek = new Date();
      startWeek.setDate(now.getDate() - 7);
      where = { createdAt: { gte: startWeek } };
    } else if (range === "month") {
      const startMonth = new Date(now.getFullYear(), now.getMonth(), 1);
      where = { createdAt: { gte: startMonth } };
    } else if (start && end) {
      // Ajustar el rango completo del día para fechas personalizadas
      // Formato esperado: YYYY-MM-DD
      const startDate = new Date(`${start}T00:00:00.000`);
      const endDate = new Date(`${end}T23:59:59.999`);
      where = { createdAt: { gte: startDate, lte: endDate } };
    }

    // Agregar filtro de caja si se especifica
    if (cashRegister) {
      where.cashRegister = cashRegister;
    }

    // Excluir ventas canceladas por coherencia del ingreso neto (Req 8.6)
    Object.assign(where, ACTIVE_SALE_WHERE);

    const salesByClient = await prisma.sale.groupBy({
      by: ['clientName'],
      _sum: { total: true },
      _count: { id: true },
      where,
      orderBy: { _sum: { total: 'desc' } },
      take: 20
    });

    const result = salesByClient.map(item => ({
      clientName: item.clientName || 'Público en General',
      total: item._sum.total || 0,
      count: item._count.id || 0
    }));

    res.json(result);
  } catch (error) {
    console.error("Error al obtener ventas por cliente:", error);
    res.status(500).json({ error: 'Error al obtener ventas por cliente' });
  }
};