import React from "react";

/** ▲/▼ badge for a % change; shows "Nuevo" when there is nothing to compare. */
const ReportDelta: React.FC<{ pct: number | null; isNew?: boolean }> = ({ pct, isNew }) => {
  if (pct === null) {
    return isNew ? <span className="sbc-delta sbc-delta--new">Nuevo</span> : null;
  }
  const rounded = Math.round(pct);
  if (rounded === 0) return <span className="sbc-delta sbc-delta--flat">= 0%</span>;
  return (
    <span className={`sbc-delta ${rounded > 0 ? "sbc-delta--up" : "sbc-delta--down"}`}>
      {rounded > 0 ? "▲" : "▼"} {Math.abs(rounded)}%
    </span>
  );
};

export default ReportDelta;
