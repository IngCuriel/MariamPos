// Single place to read `Sale.paymentMethod` (free text) on the front end.
// Mirrors mariam-pos-backend/src/utils/paymentMethods.js — keep both in sync.
//
// Stored values: "efectivo" | "tarjeta" (legacy lowercase), "Transferencia",
// "Monedero electrónico", "Regalo",
// "Mixto (Efectivo: $X, Tarjeta: $Y, Transferencia: $Z, Monedero: $W)" (solo partes con monto).

export const PAYMENT_METHOD_TRANSFER = "Transferencia";
export const PAYMENT_METHOD_WALLET = "Monedero electrónico";

export interface PaymentBreakdown {
  cash: number;
  card: number;
  transfer: number;
  wallet: number;
  gift: number;
  other: number;
  isMixed: boolean;
}

const amountAfter = (method: string, label: string): number => {
  const match = method.match(new RegExp(`${label}[:\\s]*\\$?([\\d.,]+)`, "i"));
  if (!match) return 0;
  const value = parseFloat(match[1].replace(/,/g, ""));
  return Number.isFinite(value) && value > 0 ? value : 0;
};

/** Split a sale's payment into buckets (mixed payments are split by part). */
export function paymentBreakdown(
  paymentMethod: string | null | undefined,
  total: number | null | undefined,
): PaymentBreakdown {
  const method = String(paymentMethod || "").toLowerCase();
  const amount = total || 0;
  const result: PaymentBreakdown = {
    cash: 0,
    card: 0,
    transfer: 0,
    wallet: 0,
    gift: 0,
    other: 0,
    isMixed: false,
  };

  if (method.includes("mixto")) {
    result.isMixed = true;
    result.cash = amountAfter(method, "efectivo");
    result.card = amountAfter(method, "tarjeta");
    result.transfer = amountAfter(method, "transferencia");
    result.wallet = amountAfter(method, "monedero");
  } else if (method.includes("regalo")) {
    result.gift = amount;
  } else if (method.includes("monedero")) {
    result.wallet = amount;
  } else if (method.includes("efectivo") || method === "cash") {
    result.cash = amount;
  } else if (method.includes("tarjeta") || method.includes("card")) {
    result.card = amount;
  } else if (method.includes("transfer")) {
    result.transfer = amount;
  } else {
    result.other = amount;
  }
  return result;
}

/**
 * True when the sale was paid with a known non-cash method (tarjeta,
 * transferencia, monedero, regalo or a mixto without cash). Money is not
 * refunded for these sales.
 */
export function isNonCashPayment(
  paymentMethod: string | null | undefined,
  total: number | null | undefined,
): boolean {
  const b = paymentBreakdown(paymentMethod, total);
  return b.cash <= 0 && b.other <= 0;
}

/**
 * True when the sale was paid only in cash (the only kind that can be cancelled).
 * Sales without a payment method (old data) are treated as cash.
 */
export function isCashOnlyPayment(
  paymentMethod: string | null | undefined,
  total: number | null | undefined,
): boolean {
  if (!String(paymentMethod ?? "").trim()) return true;
  const b = paymentBreakdown(paymentMethod, total);
  return !b.isMixed && b.cash > 0 && b.card + b.transfer + b.wallet + b.gift + b.other === 0;
}

export interface MixedParts {
  cash: number;
  card: number;
  transfer: number;
  wallet: number;
}

export interface MixedReferences {
  card?: string;
  transfer?: string;
  wallet?: string;
}

/**
 * Text stored in `Sale.paymentMethod` for a mixed payment. Only parts with an
 * amount are included: "Mixto (Efectivo: $10.00, Monedero: $86.00)".
 * Must match the backend builder in mariam-pos-backend/src/utils/paymentMethods.js.
 */
export function buildMixedPaymentMethod(parts: MixedParts): string {
  const labeled: Array<[string, number]> = [
    ["Efectivo", parts.cash],
    ["Tarjeta", parts.card],
    ["Transferencia", parts.transfer],
    ["Monedero", parts.wallet],
  ];
  return `Mixto (${labeled
    .filter(([, amount]) => amount > 0)
    .map(([label, amount]) => `${label}: $${amount.toFixed(2)}`)
    .join(", ")})`;
}

/** Combined reference for a mixed payment: "Tarjeta: 1234 · Monedero: W-77". */
export function buildMixedReference(refs: MixedReferences | undefined): string | undefined {
  if (!refs) return undefined;
  const parts = [
    refs.card ? `Tarjeta: ${refs.card}` : "",
    refs.transfer ? `Transferencia: ${refs.transfer}` : "",
    refs.wallet ? `Monedero: ${refs.wallet}` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : undefined;
}

/** Referencia de cobro del monedero ("WAL-000123") guardada en la venta, o null. */
export function extractWalletReference(paymentReference: string | null | undefined): string | null {
  const match = String(paymentReference ?? "").match(/WAL-\d{6,}/i);
  return match ? match[0].toUpperCase() : null;
}
