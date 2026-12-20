// Helpers shared by the touch reports (Ventas por Clientes / por Productos).

export type RangePreset = "day" | "week" | "month" | "prevMonth";

export const mxn = (n: number) =>
  (n || 0).toLocaleString("es-MX", { style: "currency", currency: "MXN" });

/** Quantity with at most 1 decimal ("12", "2.5"). */
export const qty = (n: number) =>
  Number.isInteger(n) ? String(n) : (Math.round(n * 10) / 10).toString();

/** Local date as YYYY-MM-DD (for <input type="date">). */
export const toInputDate = (d: Date) => {
  const off = d.getTimezoneOffset();
  return new Date(d.getTime() - off * 60000).toISOString().slice(0, 10);
};

export const rangeDates = (key: RangePreset): { start: string; end: string } => {
  const now = new Date();
  const today = toInputDate(now);
  switch (key) {
    case "day":
      return { start: today, end: today };
    case "week":
      return { start: toInputDate(new Date(now.getTime() - 6 * 86400000)), end: today };
    case "month":
      return { start: toInputDate(new Date(now.getFullYear(), now.getMonth(), 1)), end: today };
    case "prevMonth":
      return {
        start: toInputDate(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
        end: toInputDate(new Date(now.getFullYear(), now.getMonth(), 0)),
      };
  }
};

export const shortDate = (v?: string | null) => {
  if (!v) return "—";
  try {
    return new Date(v).toLocaleDateString("es-MX", {
      timeZone: "America/Mexico_City",
      day: "2-digit",
      month: "short",
    });
  } catch {
    return "—";
  }
};

/** "hoy", "ayer", "hace 5 días". */
export const daysAgoLabel = (v?: string | null, empty = "sin compras") => {
  if (!v) return empty;
  const diff = Math.floor((Date.now() - new Date(v).getTime()) / 86400000);
  if (diff <= 0) return "hoy";
  if (diff === 1) return "ayer";
  return `hace ${diff} días`;
};

/** % change against the previous period; null when there is no base to compare. */
export const deltaPct = (current: number, previous: number): number | null =>
  previous > 0 ? ((current - previous) / previous) * 100 : null;
