import type { CancellationMoneyMode, SaleCancellation } from "../types";
import { isNonCashPayment } from "./paymentMethods";

/** Colores de cada situación del dinero (también legibles en impresión en blanco y negro). */
export type MoneyTone = "green" | "blue" | "amber" | "gray";

export const MONEY_TONES: Record<MoneyTone, { bg: string; border: string; fg: string }> = {
  green: { bg: "#ecfdf5", border: "#34d399", fg: "#065f46" },
  blue: { bg: "#eff6ff", border: "#60a5fa", fg: "#1e40af" },
  amber: { bg: "#fffbeb", border: "#fbbf24", fg: "#92400e" },
  gray: { bg: "#f3f4f6", border: "#9ca3af", fg: "#374151" },
};

export interface MoneyInfo {
  mode: CancellationMoneyMode;
  icon: string;
  title: string;
  detail: string;
  tone: MoneyTone;
}

interface CancellationMoneyInput {
  refundMethod?: CancellationMoneyMode | string | null;
  cashMovementId?: number | null;
  refundedAmount?: number | null;
}

const KNOWN_MODES: CancellationMoneyMode[] = ["efectivo", "transferencia", "none", "sin_cobro"];

/** Modo del dinero; en cancelaciones antiguas (sin `refundMethod`) se deduce de la salida de caja. */
export function resolveMoneyMode(c: CancellationMoneyInput): CancellationMoneyMode {
  if (c.refundMethod && (KNOWN_MODES as string[]).includes(c.refundMethod)) {
    return c.refundMethod as CancellationMoneyMode;
  }
  return c.cashMovementId || (c.refundedAmount ?? 0) > 0 ? "efectivo" : "none";
}

const money = (n: number) =>
  "$" + n.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Explica con palabras simples qué pasó con el dinero de una venta cancelada. */
export function describeMoney(
  c: CancellationMoneyInput,
  sale?: { paymentMethod?: string; total?: number },
): MoneyInfo {
  const mode = resolveMoneyMode(c);
  switch (mode) {
    case "efectivo":
      return {
        mode,
        icon: "💵",
        title: "Dinero devuelto en efectivo",
        detail: `Salieron ${money(c.refundedAmount ?? 0)} de la caja.`,
        tone: "green",
      };
    case "transferencia":
      return {
        mode,
        icon: "🏦",
        title: "Dinero devuelto por transferencia",
        detail: "La devolución se hizo por fuera. No salió efectivo de la caja.",
        tone: "blue",
      };
    case "sin_cobro":
      return {
        mode,
        icon: "🧪",
        title: "Sin cobro real (capacitación o prueba)",
        detail: "Nunca entró dinero a la caja. Esta venta no cuenta en el corte.",
        tone: "gray",
      };
    default: {
      const paidWithoutCash = !!sale && isNonCashPayment(sale.paymentMethod, sale.total ?? 0);
      return {
        mode: "none",
        icon: "⚠️",
        title: "No se devolvió el dinero",
        detail: paidWithoutCash
          ? "La venta no se cobró en efectivo, no hay dinero que devolver."
          : "El dinero se quedó en la caja.",
        tone: "amber",
      };
    }
  }
}

/* ───────────── Versión HTML (para el PDF de la nota de venta) ───────────── */

const esc = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const formatDateTime = (value: string | Date): string => {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("es-MX", {
    timeZone: "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
};

/** Bloque "VENTA CANCELADA" en HTML con estilos en línea (para html2canvas). */
export function cancellationNoticeHtml(
  cancellation: SaleCancellation | null | undefined,
  sale: { paymentMethod?: string; total?: number },
): string {
  const row = (label: string, value: string) =>
    `<div style="display:flex; gap:10px; font-size:12px; margin:2px 0;"><span style="width:92px; color:#6b7280; flex-shrink:0;">${label}</span><strong style="flex:1;">${esc(value)}</strong></div>`;
  if (!cancellation) {
    return `<div style="border:2px solid #b91c1c; border-radius:8px; margin-bottom:14px; overflow:hidden;">
      <div style="background:#b91c1c; color:#fff; text-align:center; font-weight:800; letter-spacing:2px; padding:7px; font-size:14px;">VENTA CANCELADA</div>
    </div>`;
  }
  const info = describeMoney(cancellation, sale);
  const tone = MONEY_TONES[info.tone];
  return `<div style="border:2px solid #b91c1c; border-radius:8px; margin-bottom:14px; overflow:hidden;">
    <div style="background:#b91c1c; color:#fff; text-align:center; font-weight:800; letter-spacing:2px; padding:7px; font-size:14px;">VENTA CANCELADA</div>
    <div style="padding:10px 12px;">
      ${row("Motivo", cancellation.reason || "N/D")}
      ${cancellation.createdAt ? row("Fecha", formatDateTime(cancellation.createdAt)) : ""}
      ${cancellation.createdBy ? row("Cancelada por", cancellation.createdBy) : ""}
      <div style="margin-top:8px; padding:8px 10px; border:1.5px solid ${tone.border}; background:${tone.bg}; color:${tone.fg}; border-radius:6px;">
        <div style="font-size:13px; font-weight:800;">${info.icon} ${esc(info.title)}</div>
        <div style="font-size:12px; margin-top:2px;">${esc(info.detail)}</div>
      </div>
    </div>
  </div>`;
}
