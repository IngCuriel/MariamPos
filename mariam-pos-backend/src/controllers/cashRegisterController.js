import prisma from "../utils/prisma.js";
import { runExclusive } from "../utils/keyedMutex.js";
import {
  findCurrentOpenShift,
  computePaymentTotals,
  cancelledCashInDrawer,
  isCancelledSale,
  ACTIVE_SALE_WHERE,
} from "../utils/shifts.js";
import { paymentBreakdown } from "../utils/paymentMethods.js";

// Ventana en la que una petición de apertura idéntica a un turno recién creado
// se considera una repetición (doble envío) y no un intento nuevo.
const OPEN_REPLAY_WINDOW_MS = 10_000;

/**
 * ¿Esta petición de apertura repite la que acaba de crear `shift`?
 * Solo si es el mismo cajero, el mismo fondo inicial y se abrió hace segundos.
 * Otro cajero (o un fondo distinto) sobre una caja ya abierta SÍ es un error.
 */
function isReplayOfSameOpen(shift, cashierName, initialCashValue) {
  const ageMs = Date.now() - new Date(shift.startTime).getTime();
  return (
    ageMs >= 0 &&
    ageMs <= OPEN_REPLAY_WINDOW_MS &&
    (shift.cashierName ?? null) === (cashierName || null) &&
    Number(shift.initialCash) === initialCashValue
  );
}

// ============================================================
// 📌 ABRIR TURNO DE CAJA
// ============================================================
export const openShift = async (req, res) => {
  try {
    const { branch, cashRegister, cashierName, initialCash } = req.body;

    // Validaciones
    if (!branch || !cashRegister || initialCash === undefined) {
      return res.status(400).json({
        error: "Faltan datos requeridos: branch, cashRegister, initialCash",
      });
    }

    const initialCashValue = parseFloat(initialCash) || 0;

    // "Verificar si hay turno abierto" y "crear turno" deben ser UNA sola
    // operación por caja. Antes eran dos pasos sueltos: dos peticiones casi
    // simultáneas (p. ej. un doble Enter) pasaban ambas la verificación y se
    // creaban dos turnos abiertos. Con el candado, la segunda espera a que la
    // primera termine y entonces SÍ ve el turno ya creado.
    const outcome = await runExclusive(`${branch}|${cashRegister}`, async () => {
      const activeShift = await findCurrentOpenShift(prisma, branch, cashRegister);
      if (activeShift) return { created: false, shift: activeShift };

      // Generar número de turno único
      const shiftNumber = `T-${branch}-${cashRegister}-${Date.now()}`;

      // Crear nuevo turno
      const shift = await prisma.cashRegisterShift.create({
        data: {
          shiftNumber,
          branch,
          cashRegister,
          cashierName: cashierName || null,
          initialCash: initialCashValue,
          status: "OPEN",
        },
      });
      return { created: true, shift };
    });

    if (!outcome.created) {
      // Repetición de la MISMA petición (mismo cajero y fondo, recién abierto):
      // se responde con el turno que ya existe, sin error y sin crear otro. Así
      // un doble clic/Enter o un reintento no muestran un error falso.
      if (isReplayOfSameOpen(outcome.shift, cashierName, initialCashValue)) {
        return res.status(200).json(outcome.shift);
      }
      return res.status(400).json({
        error: `Ya existe un turno abierto para ${branch} - ${cashRegister}`,
        activeShift: outcome.shift,
      });
    }

    res.status(201).json(outcome.shift);
  } catch (error) {
    console.error("Error al abrir turno:", error);
    res.status(500).json({ error: "Error al abrir turno de caja" });
  }
};

// ============================================================
// 📌 CERRAR TURNO DE CAJA
// ============================================================
export const closeShift = async (req, res) => {
  try {
    const { id } = req.params;
    const { finalCash, notes } = req.body;

    if (finalCash === undefined) {
      return res.status(400).json({
        error: "Debe proporcionar el monto de efectivo contado (finalCash)",
      });
    }

    // Buscar el turno
    const shift = await prisma.cashRegisterShift.findUnique({
      where: { id: parseInt(id) },
      include: {
        sales: { include: { cancellation: { select: { refundMethod: true } } } },
        cashMovements: true,
      },
    });

    if (!shift) {
      return res.status(404).json({ error: "Turno no encontrado" });
    }

    if (shift.status !== "OPEN") {
      return res.status(400).json({
        error: `El turno ya está ${shift.status}`,
      });
    }

    // Ventas canceladas: no suman en los totales por método de pago, pero su
    // efectivo se conserva aparte para el efectivo esperado (ver más abajo).
    const allSales = shift.sales;
    const sales = allSales.filter((sale) => !isCancelledSale(sale));
    const paid = computePaymentTotals(sales);
    const totalCash = paid.cash;
    const totalCard = paid.card;
    const totalTransfer = paid.transfer;
    const totalOther = paid.other;
    const totalWallet = paid.wallet;
    const cancelledSalesCash = cancelledCashInDrawer(allSales);

    // Calcular movimientos de efectivo (entradas y salidas)
    let totalCashMovements = 0;
    shift.cashMovements.forEach((movement) => {
      if (movement.type === "ENTRADA") {
        totalCashMovements += movement.amount;
      } else if (movement.type === "SALIDA") {
        totalCashMovements -= movement.amount;
      }
    });

    // Obtener IDs de las ventas del turno
    // Créditos: se buscan sobre TODAS las ventas del turno (incluye canceladas) para
    // no cambiar la mecánica del efectivo esperado.
    const saleIds = allSales.map(sale => sale.id);

    // Obtener créditos generados durante el turno (ventas del turno que tienen crédito)
    const creditsGenerated = await prisma.clientCredit.findMany({
      where: {
        saleId: { in: saleIds },
      },
      include: {
        client: true,
        sale: true,
      },
    });

    // Calcular total de créditos generados
    const totalCreditsGenerated = creditsGenerated.reduce((sum, credit) => sum + credit.originalAmount, 0);

    // Obtener abonos recibidos durante el turno
    // Los abonos se consideran si fueron creados durante el turno
    const creditIds = creditsGenerated.map(credit => credit.id);
    const creditPayments = await prisma.creditPayment.findMany({
      where: {
        creditId: { in: creditIds },
        createdAt: {
          gte: shift.startTime,
          lte: shift.endTime || new Date(),
        },
      },
      include: {
        credit: {
          include: {
            sale: true,
            client: true,
          },
        },
      },
    });

    // Calcular abonos en efectivo (se suman al efectivo esperado)
    let totalCreditPaymentsCash = 0;
    let totalCreditPaymentsCard = 0;
    let totalCreditPaymentsOther = 0;

    creditPayments.forEach((payment) => {
      const method = (payment.paymentMethod || "").toLowerCase();
      if (method.includes("efectivo") || method === "cash" || !payment.paymentMethod) {
        // Si no se especifica método, asumimos efectivo
        totalCreditPaymentsCash += payment.amount;
      } else if (method.includes("tarjeta") || method.includes("card")) {
        totalCreditPaymentsCard += payment.amount;
      } else {
        totalCreditPaymentsOther += payment.amount;
      }
    });

    // Calcular efectivo esperado (fondo inicial + ventas en efectivo + movimientos + abonos en efectivo)
    // Calcular efectivo esperado: Fondo + Ventas efectivo + Movimientos + Abonos efectivo - Créditos generados
    // Los créditos se restan porque representan dinero que NO se recibió en efectivo
    // El efectivo de ventas canceladas se suma porque ese dinero entró a la caja; si se
    // devolvió en efectivo, la SALIDA registrada en movimientos lo compensa.
    const expectedCash = shift.initialCash + totalCash + cancelledSalesCash + totalCashMovements + totalCreditPaymentsCash - totalCreditsGenerated;

    // Calcular diferencia
    const difference = parseFloat(finalCash) - expectedCash;

    // Actualizar y cerrar el turno
    const updatedShift = await prisma.cashRegisterShift.update({
      where: { id: parseInt(id) },
      data: {
        endTime: new Date(),
        finalCash: parseFloat(finalCash),
        expectedCash,
        difference,
        totalCash,
        totalCard,
        totalTransfer,
        totalWallet,
        totalOther,
        status: "CLOSED",
        notes: notes || null,
      },
    });

    // Incluir información de créditos y abonos en la respuesta
    const response = {
      ...updatedShift,
      creditsInfo: {
        totalCreditsGenerated,
        totalCreditPaymentsCash,
        totalCreditPaymentsCard,
        totalCreditPaymentsOther,
        creditsCount: creditsGenerated.length,
        paymentsCount: creditPayments.length,
        credits: creditsGenerated,
        payments: creditPayments,
      },
    };

    res.json(response);
  } catch (error) {
    console.error("Error al cerrar turno:", error);
    res.status(500).json({ error: "Error al cerrar turno de caja" });
  }
};

// ============================================================
// 📌 OBTENER TURNO ACTIVO
// ============================================================
export const getActiveShift = async (req, res) => {
  try {
    const { branch, cashRegister } = req.query;

    if (!branch || !cashRegister) {
      return res.status(400).json({
        error: "Debe proporcionar branch y cashRegister",
      });
    }

    // Mismo criterio que ventas y devoluciones (turno abierto más reciente).
    const shift = await findCurrentOpenShift(prisma, branch, cashRegister, {
      include: {
        sales: {
          select: {
            id: true,
            total: true,
            paymentMethod: true,
            status: true,
            createdAt: true,
            cancellation: { select: { refundMethod: true } },
          },
        },
        cashMovements: {
          select: {
            id: true,
            type: true,
            amount: true,
            reason: true,
            createdAt: true,
          },
        },
      },
    });

    if (!shift) {
      return res.status(404).json({ error: "No hay turno activo" });
    }

    // Ventas canceladas: fuera de los totales mostrados; su efectivo va aparte
    // (cancelledSalesCash) porque la devolución en efectivo queda como SALIDA.
    const allSales = shift.sales;
    const validSales = allSales.filter((sale) => !isCancelledSale(sale));
    const paid = computePaymentTotals(validSales);
    const totalCash = paid.cash;
    const totalCard = paid.card;
    const totalTransfer = paid.transfer;
    const totalOther = paid.other;
    const totalWallet = paid.wallet;
    const cancelledSalesCash = cancelledCashInDrawer(allSales);

    // Calcular movimientos de efectivo (entradas y salidas)
    let totalCashMovements = 0;
    shift.cashMovements.forEach((movement) => {
      if (movement.type === "ENTRADA") {
        totalCashMovements += movement.amount;
      } else if (movement.type === "SALIDA") {
        totalCashMovements -= movement.amount;
      }
    });

    // Obtener IDs de las ventas del turno
    const saleIds = allSales.map(sale => sale.id);

    // Obtener créditos generados durante el turno
    const creditsGenerated = await prisma.clientCredit.findMany({
      where: {
        saleId: { in: saleIds },
      },
      include: {
        client: true,
        sale: true,
      },
    });

    // Calcular total de créditos generados
    const totalCreditsGenerated = creditsGenerated.reduce((sum, credit) => sum + credit.originalAmount, 0);

    // Obtener abonos recibidos durante el turno
    const creditIds = creditsGenerated.map(credit => credit.id);
    const creditPayments = await prisma.creditPayment.findMany({
      where: {
        creditId: { in: creditIds },
        createdAt: {
          gte: shift.startTime,
        },
      },
      include: {
        credit: {
          include: {
            sale: true,
            client: true,
          },
        },
      },
    });

    // Calcular abonos en efectivo
    let totalCreditPaymentsCash = 0;
    creditPayments.forEach((payment) => {
      const method = (payment.paymentMethod || "").toLowerCase();
      if (method.includes("efectivo") || method === "cash" || !payment.paymentMethod) {
        totalCreditPaymentsCash += payment.amount;
      }
    });

    // Actualizar totales en memoria (no en BD hasta cerrar)
    // El efectivo esperado incluye: fondo inicial + ventas en efectivo + movimientos + abonos en efectivo
    const shiftWithTotals = {
      ...shift,
      // Solo ventas no canceladas (el front las usa para separar regalo/otros).
      sales: validSales,
      totalCash,
      totalCard,
      totalTransfer,
      totalWallet,
      totalOther,
      // Efectivo de ventas canceladas: entra al efectivo esperado (compensa la SALIDA).
      cancelledSalesCash,
      // Calcular efectivo esperado restando créditos generados
      // Los créditos se restan porque representan dinero que NO se recibió en efectivo
      expectedCash: shift.initialCash + totalCash + cancelledSalesCash + totalCashMovements + totalCreditPaymentsCash - totalCreditsGenerated,
      creditsInfo: {
        totalCreditsGenerated,
        totalCreditPaymentsCash,
        creditsCount: creditsGenerated.length,
        paymentsCount: creditPayments.length,
        credits: creditsGenerated,
        payments: creditPayments,
      },
    };

    res.json(shiftWithTotals);
  } catch (error) {
    console.error("Error al obtener turno activo:", error);
    res.status(500).json({ error: "Error al obtener turno activo" });
  }
};

// ============================================================
// 📌 OBTENER TURNOS ABIERTOS (FILTRADOS POR CAJA Y/O SUCURSAL)
// ============================================================
export const getAllOpenShifts = async (req, res) => {
  try {
    const { cashRegister, branch } = req.query;

    // Construir filtro dinámico
    const where = {
      status: "OPEN",
    };

    // Si se proporciona cashRegister, filtrar por caja
    if (cashRegister) {
      where.cashRegister = cashRegister;
    }

    // Si se proporciona branch, filtrar por sucursal
    if (branch) {
      where.branch = branch;
    }

    const shifts = await prisma.cashRegisterShift.findMany({
      where,
      include: {
        sales: {
          where: ACTIVE_SALE_WHERE,
          select: {
            id: true,
            total: true,
            paymentMethod: true,
            createdAt: true,
          },
        },
        cashMovements: {
          select: {
            id: true,
            type: true,
            amount: true,
            reason: true,
            createdAt: true,
          },
        },
      },
      orderBy: {
        startTime: "desc",
      },
    });

    res.json(shifts);
  } catch (error) {
    console.error("Error al obtener turnos abiertos:", error);
    res.status(500).json({ error: "Error al obtener turnos abiertos" });
  }
};

// ============================================================
// 📌 OBTENER TURNO POR ID
// ============================================================
export const getShiftById = async (req, res) => {
  try {
    const { id } = req.params;

    const shift = await prisma.cashRegisterShift.findUnique({
      where: { id: parseInt(id) },
      include: {
        sales: {
          where: ACTIVE_SALE_WHERE,
          include: {
            details: {
              include: {
                product: true,
              },
            },
          },
          orderBy: {
            createdAt: "desc",
          },
        },
      },
    });

    if (!shift) {
      return res.status(404).json({ error: "Turno no encontrado" });
    }

    res.json(shift);
  } catch (error) {
    console.error("Error al obtener turno:", error);
    res.status(500).json({ error: "Error al obtener turno" });
  }
};

// ============================================================
// 📌 LISTAR TURNOS POR RANGO DE FECHAS
// ============================================================
export const getShiftsByDateRange = async (req, res) => {
  try {
    const { startDate, endDate, branch, cashRegister, status } = req.query;

    let where = {};

    // Filtro por fechas
    if (startDate && endDate) {
      const start = new Date(`${startDate}T00:00:00.000`);
      const end = new Date(`${endDate}T23:59:59.999`);
      where.startTime = {
        gte: start,
        lte: end,
      };
    }

    // Filtro por sucursal
    if (branch) {
      where.branch = branch;
    }

    // Filtro por caja
    if (cashRegister) {
      where.cashRegister = cashRegister;
    }

    // Filtro por estado
    if (status) {
      where.status = status;
    }

    const shifts = await prisma.cashRegisterShift.findMany({
      where,
      include: {
        sales: {
          where: ACTIVE_SALE_WHERE,
          select: {
            id: true,
            total: true,
            paymentMethod: true,
          },
        },
      },
      orderBy: {
        startTime: "desc",
      },
    });

    res.json(shifts);
  } catch (error) {
    console.error("Error al obtener turnos:", error);
    res.status(500).json({ error: "Error al obtener turnos" });
  }
};

// ============================================================
// 📌 RESUMEN DE TURNO
// ============================================================
export const getShiftSummary = async (req, res) => {
  try {
    const { id } = req.params;

    const shift = await prisma.cashRegisterShift.findUnique({
      where: { id: parseInt(id) },
      include: {
        sales: {
          include: {
            details: {
              include: {
                product: true,
              },
            },
            cancellation: { select: { refundMethod: true } },
          },
        },
        cashMovements: true,
      },
    });

    if (!shift) {
      return res.status(404).json({ error: "Turno no encontrado" });
    }

    // Calcular estadísticas
    // Las ventas canceladas se listan (salesForSummary) pero no suman en estadísticas ni totales.
    const validSales = shift.sales.filter((sale) => !isCancelledSale(sale));
    const cancelledSalesCash = cancelledCashInDrawer(shift.sales);
    const totalSales = validSales.length;
    const totalAmount = validSales.reduce((sum, sale) => sum + (sale.total || 0), 0);
    const averageTicket = totalSales > 0 ? totalAmount / totalSales : 0;

    // Desglose por método de pago
    // Usar claves normalizadas en minúsculas para consistencia
    // Claves en minúsculas: efectivo, tarjeta, transferencia, monedero, regalo, otros.
    // Un pago mixto suma una venta en cada parte que tenga monto.
    const paymentMethods = {};
    const addMethod = (key, amount) => {
      if (amount <= 0) return;
      if (!paymentMethods[key]) paymentMethods[key] = { count: 0, total: 0 };
      paymentMethods[key].count += 1;
      paymentMethods[key].total += amount;
    };
    validSales.forEach((sale) => {
      const b = paymentBreakdown(sale.paymentMethod, sale.total);
      addMethod("efectivo", b.cash);
      addMethod("tarjeta", b.card);
      addMethod("transferencia", b.transfer);
      addMethod("monedero", b.wallet);
      addMethod("regalo", b.gift);
      addMethod("otros", b.other);
    });

    // Calcular movimientos de efectivo
    let totalCashMovements = 0;
    const movements = shift.cashMovements || [];
    movements.forEach((movement) => {
      if (movement.type === "ENTRADA") {
        totalCashMovements += movement.amount;
      } else if (movement.type === "SALIDA") {
        totalCashMovements -= movement.amount;
      }
    });

    // Obtener IDs de las ventas del turno
    const saleIds = shift.sales.map(sale => sale.id);

    // Obtener créditos generados durante el turno
    const creditsGenerated = await prisma.clientCredit.findMany({
      where: {
        saleId: { in: saleIds },
      },
      include: {
        client: true,
        sale: true,
      },
    });

    // Calcular total de créditos generados
    const totalCreditsGenerated = creditsGenerated.reduce((sum, credit) => sum + credit.originalAmount, 0);

    // Obtener abonos recibidos DURANTE el turno.
    // Fuente principal: abonos con shiftId = este turno (dato explícito y exacto,
    // funciona aunque el crédito se haya generado en otro turno / otra caja).
    // Fallback (datos históricos sin shiftId): abonos a créditos generados en
    // este turno dentro de su ventana de fechas.
    const creditIds = creditsGenerated.map((credit) => credit.id);
    const paymentInclude = {
      credit: {
        include: {
          sale: true,
          client: true,
        },
      },
    };

    const paymentsByShift = await prisma.creditPayment.findMany({
      where: { shiftId: shift.id },
      include: paymentInclude,
    });

    const legacyPayments = creditIds.length
      ? await prisma.creditPayment.findMany({
          where: {
            shiftId: null,
            creditId: { in: creditIds },
            createdAt: {
              gte: shift.startTime,
              lte: shift.endTime || new Date(),
            },
          },
          include: paymentInclude,
        })
      : [];

    // Unir sin duplicar por id.
    const paymentsById = new Map();
    [...paymentsByShift, ...legacyPayments].forEach((p) => paymentsById.set(p.id, p));
    const creditPayments = Array.from(paymentsById.values());

    // Calcular abonos en efectivo, tarjeta y otros
    let totalCreditPaymentsCash = 0;
    let totalCreditPaymentsCard = 0;
    let totalCreditPaymentsOther = 0;

    creditPayments.forEach((payment) => {
      const method = (payment.paymentMethod || "").toLowerCase();
      if (method.includes("efectivo") || method === "cash" || !payment.paymentMethod) {
        totalCreditPaymentsCash += payment.amount;
      } else if (method.includes("tarjeta") || method.includes("card")) {
        totalCreditPaymentsCard += payment.amount;
      } else {
        totalCreditPaymentsOther += payment.amount;
      }
    });

    // Calcular ventas en efectivo basándose en las ventas actuales
    // Ahora todas las claves están en minúsculas, así que solo buscamos en minúsculas
    const ventasEfectivo = paymentMethods["efectivo"]?.total || 0;
    const ventasTarjeta = paymentMethods["tarjeta"]?.total || 0;
    const ventasTransferencia = paymentMethods["transferencia"]?.total || 0;
    const ventasMonedero = paymentMethods["monedero"]?.total || 0;
    const ventasOtros = (paymentMethods["otros"]?.total || 0) + (paymentMethods["regalo"]?.total || 0);

    // Calcular efectivo esperado (incluye movimientos, abonos en efectivo y resta créditos generados)
    // Los créditos se restan porque representan dinero que NO se recibió en efectivo
    // Siempre calcular basándose en valores actuales, no en valores almacenados
    // + efectivo de ventas canceladas: ese dinero entró a caja; la SALIDA de la devolución lo compensa.
    const calculatedExpectedCash = shift.initialCash + ventasEfectivo + cancelledSalesCash + totalCashMovements + totalCreditPaymentsCash - totalCreditsGenerated;

    // Preparar ventas para el resumen (solo campos necesarios)
    const salesForSummary = shift.sales.map(sale => ({
      id: sale.id,
      folio: sale.folio || sale.id.toString(),
      total: sale.total,
      paymentMethod: sale.paymentMethod,
      clientName: sale.clientName,
      createdAt: sale.createdAt,
      status: sale.status,
    }));

    const summary = {
      shift: {
        id: shift.id,
        shiftNumber: shift.shiftNumber,
        branch: shift.branch,
        cashRegister: shift.cashRegister,
        cashierName: shift.cashierName,
        startTime: shift.startTime,
        endTime: shift.endTime,
        status: shift.status,
        initialCash: shift.initialCash,
        finalCash: shift.finalCash,
        expectedCash: calculatedExpectedCash, // Valor calculado basado en ventas actuales
        difference: shift.difference,
        notes: shift.notes,
      },
      totals: {
        totalCash: ventasEfectivo, // Suma de todas las ventas en efectivo
        totalCard: ventasTarjeta, // Suma de todas las ventas en tarjeta
        totalTransfer: ventasTransferencia, // Suma de todas las ventas en transferencia
        totalWallet: ventasMonedero, // Suma de todas las ventas con monedero electrónico
        totalOther: ventasOtros, // Suma de otros métodos + regalos
        cancelledSalesCash, // Efectivo de ventas canceladas (no incluido arriba)
      },
      statistics: {
        totalSales,
        totalAmount,
        averageTicket,
      },
      paymentMethods,
      sales: salesForSummary, // Incluir ventas en el summary
      cashMovements: movements, // Incluir movimientos en el summary
      cashMovementsSummary: {
        totalEntradas: movements.filter(m => m.type === "ENTRADA").reduce((sum, m) => sum + m.amount, 0),
        totalSalidas: movements.filter(m => m.type === "SALIDA").reduce((sum, m) => sum + m.amount, 0),
        neto: totalCashMovements,
      },
      creditsInfo: {
        totalCreditsGenerated,
        totalCreditPaymentsCash,
        totalCreditPaymentsCard,
        totalCreditPaymentsOther,
        creditsCount: creditsGenerated.length,
        paymentsCount: creditPayments.length,
        credits: creditsGenerated,
        payments: creditPayments,
      },
    };

    res.json(summary);
  } catch (error) {
    console.error("Error al obtener resumen de turno:", error);
    res.status(500).json({ error: "Error al obtener resumen de turno" });
  }
};

// ============================================================
// 📌 CANCELAR TURNO
// ============================================================
export const cancelShift = async (req, res) => {
  try {
    const { id } = req.params;

    const shift = await prisma.cashRegisterShift.findUnique({
      where: { id: parseInt(id) },
      include: {
        sales: true,
      },
    });

    if (!shift) {
      return res.status(404).json({ error: "Turno no encontrado" });
    }

    if (shift.status !== "OPEN") {
      return res.status(400).json({
        error: `No se puede cancelar un turno que está ${shift.status}`,
      });
    }

    // Solo permitir cancelar si no tiene ventas
    if (shift.sales.length > 0) {
      return res.status(400).json({
        error: "No se puede cancelar un turno que tiene ventas registradas",
      });
    }

    const cancelledShift = await prisma.cashRegisterShift.update({
      where: { id: parseInt(id) },
      data: {
        status: "CANCELLED",
        endTime: new Date(),
      },
    });

    res.json(cancelledShift);
  } catch (error) {
    console.error("Error al cancelar turno:", error);
    res.status(500).json({ error: "Error al cancelar turno" });
  }
};

// ============================================================
// 📌 REGISTRAR MOVIMIENTO DE EFECTIVO (ENTRADA O SALIDA)
// ============================================================
export const createCashMovement = async (req, res) => {
  try {
    const { shiftId, type, amount, reason, notes, createdBy } = req.body;

    // Validaciones
    if (!shiftId || !type || amount === undefined) {
      return res.status(400).json({
        error: "Faltan datos requeridos: shiftId, type, amount",
      });
    }

    if (type !== "ENTRADA" && type !== "SALIDA") {
      return res.status(400).json({
        error: "El tipo debe ser ENTRADA o SALIDA",
      });
    }

    if (amount <= 0) {
      return res.status(400).json({
        error: "El monto debe ser mayor a 0",
      });
    }

    // Verificar que el turno existe y está abierto
    const shift = await prisma.cashRegisterShift.findUnique({
      where: { id: parseInt(shiftId) },
    });

    if (!shift) {
      return res.status(404).json({ error: "Turno no encontrado" });
    }

    if (shift.status !== "OPEN") {
      return res.status(400).json({
        error: "Solo se pueden registrar movimientos en turnos abiertos",
      });
    }

    // Crear el movimiento
    const movement = await prisma.cashMovement.create({
      data: {
        shiftId: parseInt(shiftId),
        type,
        amount: parseFloat(amount),
        reason: reason || null,
        notes: notes || null,
        createdBy: createdBy || null,
      },
    });

    res.status(201).json(movement);
  } catch (error) {
    console.error("Error al registrar movimiento de efectivo:", error);
    res.status(500).json({ error: "Error al registrar movimiento de efectivo" });
  }
};

// ============================================================
// 📌 OBTENER MOVIMIENTOS DE EFECTIVO DE UN TURNO
// ============================================================
export const getCashMovementsByShift = async (req, res) => {
  try {
    const { shiftId } = req.params;

    const movements = await prisma.cashMovement.findMany({
      where: {
        shiftId: parseInt(shiftId),
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    res.json(movements);
  } catch (error) {
    console.error("Error al obtener movimientos de efectivo:", error);
    res.status(500).json({ error: "Error al obtener movimientos de efectivo" });
  }
};

// ============================================================
// 📌 OBTENER MOVIMIENTOS DE EFECTIVO POR RANGO DE FECHAS
// ============================================================
export const getCashMovementsByDateRange = async (req, res) => {
  try {
    const { startDate, endDate } = req.query;

    if (!startDate || !endDate) {
      return res.status(400).json({ error: "Debe proporcionar startDate y endDate" });
    }

    const start = new Date(`${startDate}T00:00:00.000`);
    const end = new Date(`${endDate}T23:59:59.999`);

    const movements = await prisma.cashMovement.findMany({
      where: {
        createdAt: {
          gte: start,
          lte: end,
        },
      },
      include: {
        shift: {
          select: {
            id: true,
            shiftNumber: true,
            branch: true,
            cashRegister: true,
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    res.json(movements);
  } catch (error) {
    console.error("Error al obtener movimientos por rango de fechas:", error);
    res.status(500).json({ error: "Error al obtener movimientos por rango de fechas" });
  }
};

// ============================================================
// 📌 ELIMINAR MOVIMIENTO DE EFECTIVO
// ============================================================
export const deleteCashMovement = async (req, res) => {
  try {
    const { id } = req.params;

    // Verificar que el movimiento existe
    const movement = await prisma.cashMovement.findUnique({
      where: { id: parseInt(id) },
      include: {
        shift: true,
      },
    });

    if (!movement) {
      return res.status(404).json({ error: "Movimiento no encontrado" });
    }

    // Solo permitir eliminar si el turno está abierto
    if (movement.shift.status !== "OPEN") {
      return res.status(400).json({
        error: "Solo se pueden eliminar movimientos de turnos abiertos",
      });
    }

    // Eliminar el movimiento
    await prisma.cashMovement.delete({
      where: { id: parseInt(id) },
    });

    res.json({ message: "Movimiento eliminado correctamente" });
  } catch (error) {
    console.error("Error al eliminar movimiento de efectivo:", error);
    res.status(500).json({ error: "Error al eliminar movimiento de efectivo" });
  }
};

// ============================================================
// 📌 OBTENER HISTORIAL DE MOVIMIENTOS POR RANGO DE FECHAS
// ============================================================
export const getCashMovementsHistory = async (req, res) => {
  try {
    const { startDate, endDate, cashRegister } = req.query;

    if (!startDate || !endDate) {
      return res.status(400).json({ error: "Debe proporcionar startDate y endDate" });
    }

    const start = new Date(`${startDate}T00:00:00.000`);
    const end = new Date(`${endDate}T23:59:59.999`);

    const where = {
      createdAt: {
        gte: start,
        lte: end,
      },
    };

    // Agregar filtro de caja si se especifica
    if (cashRegister) {
      where.shift = {
        cashRegister: cashRegister,
      };
    }

    const movements = await prisma.cashMovement.findMany({
      where,
      include: {
        shift: {
          select: {
            id: true,
            shiftNumber: true,
            branch: true,
            cashRegister: true,
            cashierName: true,
            startTime: true,
            endTime: true,
            status: true,
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    res.json(movements);
  } catch (error) {
    console.error("Error al obtener historial de movimientos:", error);
    res.status(500).json({ error: "Error al obtener historial de movimientos" });
  }
};

