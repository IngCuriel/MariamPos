// utils/shifts.js
import { paymentBreakdown } from "./paymentMethods.js";
// Única fuente de verdad para "cuál es el turno abierto de una caja".
//
// Antes cada módulo lo resolvía a su manera: la pantalla de turno tomaba el más
// NUEVO (orderBy startTime desc) y ventas/devoluciones tomaban el que devolviera
// la base sin ordenar (en la práctica el más VIEJO). Si por algún motivo había dos
// turnos abiertos en la misma caja, las ventas caían en uno y el cierre se hacía
// sobre el otro. Ahora todos usan este mismo criterio.

/** Más reciente primero; `id` desempata si dos turnos tienen el mismo instante. */
export const CURRENT_SHIFT_ORDER = [{ startTime: "desc" }, { id: "desc" }];

/**
 * Turno abierto vigente de una caja (el más reciente), o null.
 *
 * @param {object} db - `prisma` o el cliente de una transacción (`tx`).
 * @param {string} branch
 * @param {string} cashRegister
 * @param {object} [extra] - Opciones extra de Prisma (p. ej. `include`, `select`).
 */
export function findCurrentOpenShift(db, branch, cashRegister, extra = {}) {
  if (!branch || !cashRegister) return Promise.resolve(null);
  return db.cashRegisterShift.findFirst({
    where: { branch, cashRegister, status: "OPEN" },
    orderBy: CURRENT_SHIFT_ORDER,
    ...extra,
  });
}

/** Filtro Prisma para ventas NO canceladas. Conserva las de status null (ventas viejas):
 *  `status: { not: "Cancelada" }` solo, descarta los NULL en SQL. */
export const ACTIVE_SALE_WHERE = {
  OR: [{ status: null }, { status: { not: "Cancelada" } }],
};

export const isCancelledSale = (sale) => sale?.status === "Cancelada";

/** Modo de cancelación "sin cobro real" (capacitación o prueba): el dinero nunca entró a la caja. */
export const NO_CASH_COLLECTED = "sin_cobro";

/** Cancelación sin cobro real. Requiere cargar `cancellation` en la venta. */
export const isUncollectedCancellation = (sale) =>
  sale?.cancellation?.refundMethod === NO_CASH_COLLECTED;

/**
 * Totales por método de pago de un arreglo de ventas (pago mixto desglosado).
 * Regalo y métodos desconocidos van en `other`; el monedero tiene su propio total.
 */
export function computePaymentTotals(sales) {
  const totals = { cash: 0, card: 0, transfer: 0, wallet: 0, other: 0 };
  for (const sale of sales) {
    const b = paymentBreakdown(sale.paymentMethod, sale.total);
    totals.cash += b.cash;
    totals.card += b.card;
    totals.transfer += b.transfer;
    totals.wallet += b.wallet;
    totals.other += b.gift + b.other;
  }
  return totals;
}

/**
 * Efectivo de ventas canceladas que SÍ entró a la caja. Excluye las canceladas
 * "sin cobro real" (capacitación/prueba), cuyo dinero nunca existió.
 */
export function cancelledCashInDrawer(sales) {
  return computePaymentTotals(
    sales.filter((sale) => isCancelledSale(sale) && !isUncollectedCancellation(sale))
  ).cash;
}
