import React from "react";

import type { SaleCancellation } from "../../types/index";
import { MONEY_TONES, describeMoney, type MoneyInfo } from "../../utils/cancellationInfo";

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

/** Recuadro que explica qué pasó con el dinero (devuelto, no devuelto o sin cobro real). */
export const MoneyStatusBox: React.FC<{ info: MoneyInfo }> = ({ info }) => {
  const tone = MONEY_TONES[info.tone];
  return (
    <div
      style={{
        marginTop: "8px",
        padding: "8px 10px",
        border: `1.5px solid ${tone.border}`,
        background: tone.bg,
        color: tone.fg,
        borderRadius: "6px",
      }}
    >
      <div style={{ fontWeight: 800, fontSize: "13px" }}>
        {info.icon} {info.title}
      </div>
      <div style={{ marginTop: "2px", fontSize: "12px" }}>{info.detail}</div>
    </div>
  );
};

interface CancellationNoticeProps {
  cancellation?: SaleCancellation | null;
  sale: { paymentMethod?: string; total?: number };
}

/** Bloque "VENTA CANCELADA" del ticket: motivo, quién, cuándo y qué pasó con el dinero. */
const CancellationNotice: React.FC<CancellationNoticeProps> = ({ cancellation, sale }) => {
  const row = (label: string, value: string) => (
    <div style={{ display: "flex", gap: "8px", margin: "2px 0" }}>
      <span style={{ width: "86px", flexShrink: 0, color: "#6b7280" }}>{label}</span>
      <strong style={{ flex: 1, textAlign: "left", wordBreak: "break-word" }}>{value}</strong>
    </div>
  );

  return (
    <div
      style={{
        margin: "8px 0",
        border: "2px solid #b91c1c",
        borderRadius: "8px",
        overflow: "hidden",
        background: "white",
      }}
    >
      <div
        style={{
          background: "#b91c1c",
          color: "white",
          textAlign: "center",
          fontWeight: 800,
          letterSpacing: "2px",
          padding: "6px",
        }}
      >
        VENTA CANCELADA
      </div>
      {cancellation && (
        <div style={{ padding: "8px 10px", fontSize: "12px" }}>
          {row("Motivo", cancellation.reason || "N/D")}
          {cancellation.createdAt && row("Fecha", formatDateTime(cancellation.createdAt))}
          {cancellation.createdBy && row("Cancelada por", cancellation.createdBy)}
          <MoneyStatusBox info={describeMoney(cancellation, sale)} />
        </div>
      )}
    </div>
  );
};

export default CancellationNotice;
