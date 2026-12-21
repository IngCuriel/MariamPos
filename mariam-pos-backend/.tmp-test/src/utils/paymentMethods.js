// utils/paymentMethods.js
// Single source of truth for reading `Sale.paymentMethod` (a free-text field).
//
// Stored values:
//   "efectivo" | "tarjeta"                      (legacy lowercase, still used)
//   "Transferencia" | "Monedero electrónico" | "Regalo"
//   "Mixto (Efectivo: $X, Tarjeta: $Y, Transferencia: $Z, Monedero: $W)" (solo partes con monto)
// Matching is case-insensitive and order matters (mixto first).

/** Canonical values stored for the new methods. */
export const PAYMENT_METHOD_TRANSFER = "Transferencia";
export const PAYMENT_METHOD_WALLET = "Monedero electrónico";

const amountAfter = (method, label) => {
  const match = method.match(new RegExp(`${label}[:\\s]*\\$?([\\d.,]+)`, "i"));
  if (!match) return 0;
  const value = parseFloat(match[1].replace(/,/g, ""));
  return Number.isFinite(value) && value > 0 ? value : 0;
};

/**
 * Split a sale's payment into buckets.
 * @param {string | null | undefined} paymentMethod
 * @param {number} total sale total (used for single-method payments)
 * @returns {{ cash: number, card: number, transfer: number, wallet: number, gift: number, other: number, isMixed: boolean }}
 */
export function paymentBreakdown(paymentMethod, total) {
  const method = String(paymentMethod || "").toLowerCase();
  const amount = total || 0;
  const result = { cash: 0, card: 0, transfer: 0, wallet: 0, gift: 0, other: 0, isMixed: false };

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
 * True when the payment is a KNOWN non-cash method (tarjeta, transferencia,
 * monedero, regalo, or a mixto with no cash part). Unknown/empty methods
 * (old data) return false so they keep the previous refund behaviour.
 */
export function isNonCashPayment(paymentMethod, total) {
  const b = paymentBreakdown(paymentMethod, total);
  return b.cash <= 0 && b.other <= 0;
}

/**
 * Text stored for a mixed payment; only parts with an amount are included.
 * Must match the front builder (mariam-pos-front/src/utils/paymentMethods.ts).
 * @param {{ cash: number, card: number, transfer: number, wallet: number }} parts
 */
export function buildMixedPaymentMethod(parts) {
  const labeled = [
    ["Efectivo", parts.cash],
    ["Tarjeta", parts.card],
    ["Transferencia", parts.transfer],
    ["Monedero", parts.wallet],
  ];
  return `Mixto (${labeled
    .filter(([, amount]) => amount > 0)
    .map(([label, amount]) => `${label}: $${Number(amount).toFixed(2)}`)
    .join(", ")})`;
}

/** True for an empty name or "Público en General" (any accents/case). */
export function isGeneralPublicName(name) {
  return (
    !name ||
    String(name)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim()
      .toLowerCase() === "publico en general"
  );
}
