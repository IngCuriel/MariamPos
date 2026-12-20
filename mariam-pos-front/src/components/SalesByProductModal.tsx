import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IoClose } from "react-icons/io5";
import {
  getProductSalesDetail,
  getProductSalesReport,
  type ProductSalesDetail,
  type ProductSalesReport,
  type ProductSalesRow,
} from "../api/sales";
import ReportDelta from "./ReportDelta";
import {
  daysAgoLabel,
  deltaPct,
  mxn,
  qty,
  rangeDates,
  shortDate,
  type RangePreset,
} from "../utils/reportFormat";
// Mismo look que "Ventas por Clientes": se reutilizan sus clases (sbc-) y se
// agregan solo las propias de productos (spb-).
import "../styles/components/salesByClientModal.css";
import "../styles/components/salesByProductModal.css";

interface SalesByProductModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type RangeKey = RangePreset | "custom";
type SortKey = "revenue" | "units" | "margin" | "marginPct" | "growth" | "slow";
type View = "ranking" | "stock" | "idle";

const RANGES: Array<{ key: RangePreset; label: string }> = [
  { key: "day", label: "Hoy" },
  { key: "week", label: "7 días" },
  { key: "month", label: "Este mes" },
  { key: "prevMonth", label: "Mes anterior" },
];

const SORTS: Array<{ key: SortKey; label: string }> = [
  { key: "revenue", label: "Más ingresos" },
  { key: "units", label: "Más unidades" },
  { key: "margin", label: "Mayor margen ($)" },
  { key: "marginPct", label: "Mayor margen (%)" },
  { key: "growth", label: "Mayor crecimiento" },
  { key: "slow", label: "Menos vendidos" },
];

const COVER_OPTIONS = [3, 7, 14];
/** Días de venta que se sugiere tener en inventario al reabastecer. */
const TARGET_COVER_DAYS = 14;

const SalesByProductModal: React.FC<SalesByProductModalProps> = ({ isOpen, onClose }) => {
  const initial = rangeDates("week");
  const [range, setRange] = useState<RangeKey>("week");
  const [start, setStart] = useState(initial.start);
  const [end, setEnd] = useState(initial.end);
  const [report, setReport] = useState<ProductSalesReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [view, setView] = useState<View>("ranking");
  const [search, setSearch] = useState("");
  // Filtros jerárquicos: Departamento → Categoría ("" = todos).
  const [department, setDepartment] = useState("");
  const [category, setCategory] = useState("");
  const [sort, setSort] = useState<SortKey>("revenue");
  const [coverDays, setCoverDays] = useState(7);

  const [expanded, setExpanded] = useState<number | null>(null);
  const [details, setDetails] = useState<Record<number, ProductSalesDetail | "loading" | "error">>({});
  const requestId = useRef(0);

  const load = useCallback(async (from: string, to: string) => {
    if (!from || !to || from > to) return;
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    try {
      const data = await getProductSalesReport({ start: from, end: to });
      if (id !== requestId.current) return;
      setReport(data);
      setExpanded(null);
      setDetails({});
    } catch (err) {
      if (id !== requestId.current) return;
      console.error("Error cargando ventas por producto:", err);
      setError("No se pudo cargar el reporte. Intenta de nuevo.");
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    void load(start, end);
    // Solo al abrir; los cambios de rango llaman a load explícitamente.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  const pickRange = (key: RangePreset) => {
    const dates = rangeDates(key);
    setRange(key);
    setStart(dates.start);
    setEnd(dates.end);
    void load(dates.start, dates.end);
  };

  const changeDate = (which: "start" | "end", value: string) => {
    const nextStart = which === "start" ? value : start;
    const nextEnd = which === "end" ? value : end;
    if (which === "start") setStart(value);
    else setEnd(value);
    setRange("custom");
    if (nextStart && nextEnd && nextStart <= nextEnd) void load(nextStart, nextEnd);
  };

  const loadDetail = async (id: number) => {
    setDetails((prev) => ({ ...prev, [id]: "loading" }));
    try {
      const data = await getProductSalesDetail({ productId: id, start, end });
      setDetails((prev) => ({ ...prev, [id]: data }));
    } catch (err) {
      console.error("Error cargando detalle del producto:", err);
      setDetails((prev) => ({ ...prev, [id]: "error" }));
    }
  };

  const toggleRow = (id: number) => {
    if (expanded === id) {
      setExpanded(null);
      return;
    }
    setExpanded(id);
    if (details[id] && details[id] !== "error") return;
    void loadDetail(id);
  };

  const days = report?.period.days ?? 1;

  const textMatches = useCallback(
    (name: string, code: string | null) => {
      const term = search.trim().toLowerCase();
      if (!term) return true;
      return name.toLowerCase().includes(term) || (code ?? "").toLowerCase().includes(term);
    },
    [search],
  );

  const inScope = useCallback(
    (dept: string, cat: string) => (!department || dept === department) && (!category || cat === category),
    [department, category],
  );

  /** Resumen por departamento (sobre todo el periodo, sin filtrar por departamento/categoría). */
  const departmentChips = useMemo(() => {
    const map = new Map<string, { name: string; icon: string | null; revenue: number; products: number }>();
    for (const p of report?.products ?? []) {
      const row = map.get(p.department) || { name: p.department, icon: p.departmentIcon, revenue: 0, products: 0 };
      row.revenue += p.revenue;
      row.products += 1;
      map.set(p.department, row);
    }
    return [...map.values()].sort((a, b) => b.revenue - a.revenue);
  }, [report]);

  /** Categorías del departamento elegido (o todas si no hay departamento). */
  const categoryChips = useMemo(() => {
    const map = new Map<string, { name: string; revenue: number; products: number }>();
    for (const p of report?.products ?? []) {
      if (department && p.department !== department) continue;
      const row = map.get(p.category) || { name: p.category, revenue: 0, products: 0 };
      row.revenue += p.revenue;
      row.products += 1;
      map.set(p.category, row);
    }
    return [...map.values()].sort((a, b) => b.revenue - a.revenue);
  }, [report, department]);

  const pickDepartment = (name: string) => {
    setDepartment(name === department ? "" : name);
    setCategory("");
    setExpanded(null);
  };

  const pickCategory = (name: string) => {
    setCategory(name === category ? "" : name);
    setExpanded(null);
  };

  /**
   * Productos dentro del departamento/categoría elegidos, con participación y clase
   * ABC recalculadas SOBRE ese grupo (así "A" significa lo que más vende dentro de
   * la selección, no del negocio completo).
   */
  const scopeRows = useMemo(() => {
    if (!report) return [];
    const rows = report.products
      .filter((p) => inScope(p.department, p.category))
      .sort((a, b) => b.revenue - a.revenue);
    const total = rows.reduce((sum, p) => sum + p.revenue, 0);
    let cumulative = 0;
    return rows.map((p) => {
      const before = total > 0 ? cumulative / total : 0;
      cumulative += p.revenue;
      return {
        ...p,
        sharePct: total > 0 ? Math.round((p.revenue / total) * 1000) / 10 : 0,
        abc: (before < 0.8 ? "A" : before < 0.95 ? "B" : "C") as ProductSalesRow["abc"],
      };
    });
  }, [report, inScope]);

  /** Totales del grupo elegido (con filtros = recalculados; sin filtros = los del servidor). */
  const scopeTotals = useMemo(() => {
    if (!report) return null;
    if (!department && !category) return report.totals;
    const revenue = scopeRows.reduce((s, p) => s + p.revenue, 0);
    const withCost = scopeRows.filter((p) => p.margin !== null);
    const costRevenue = withCost.reduce((s, p) => s + p.revenue, 0);
    const marginAmount = withCost.reduce((s, p) => s + (p.margin ?? 0), 0);
    return {
      ...report.totals,
      revenue,
      units: scopeRows.reduce((s, p) => s + p.units, 0),
      products: scopeRows.length,
      prevRevenue: scopeRows.reduce((s, p) => s + p.prevRevenue, 0),
      prevUnits: scopeRows.reduce((s, p) => s + p.prevUnits, 0),
      marginAmount,
      marginPct: costRevenue > 0 ? (marginAmount / costRevenue) * 100 : null,
      costCoveragePct: revenue > 0 ? Math.round((costRevenue / revenue) * 100) : 0,
      classACount: scopeRows.filter((p) => p.abc === "A").length,
    };
  }, [report, scopeRows, department, category]);

  const totals = scopeTotals;

  // ---- Ranking ----
  const ranking = useMemo(() => {
    const rows = scopeRows.filter((p) => textMatches(p.name, p.code));
    const growth = (p: ProductSalesRow) => deltaPct(p.revenue, p.prevRevenue) ?? -Infinity;
    const sorters: Record<SortKey, (a: ProductSalesRow, b: ProductSalesRow) => number> = {
      revenue: (a, b) => b.revenue - a.revenue,
      units: (a, b) => b.units - a.units,
      margin: (a, b) => (b.margin ?? -Infinity) - (a.margin ?? -Infinity),
      marginPct: (a, b) => (b.marginPct ?? -Infinity) - (a.marginPct ?? -Infinity),
      growth: (a, b) => growth(b) - growth(a),
      slow: (a, b) => a.revenue - b.revenue,
    };
    return [...rows].sort(sorters[sort]);
  }, [scopeRows, textMatches, sort]);

  const maxRevenue = useMemo(() => Math.max(1, ...ranking.map((p) => p.revenue)), [ranking]);

  // ---- Por agotarse: cobertura menor al umbral, o en/bajo el mínimo ----
  const needsStock = useMemo(() => {
    if (!report) return [];
    return scopeRows
      .filter((p) => {
        if (p.stock === null) return false;
        const lowCover = p.daysOfCover !== null && p.daysOfCover <= coverDays;
        const belowMin = (p.minStock ?? 0) > 0 && p.stock <= (p.minStock ?? 0);
        return lowCover || belowMin;
      })
      .filter((p) => textMatches(p.name, p.code))
      .sort((a, b) => (a.daysOfCover ?? Infinity) - (b.daysOfCover ?? Infinity));
  }, [report, scopeRows, coverDays, textMatches]);

  const scopedIdle = useMemo(
    () => (report?.noMovement ?? []).filter((p) => inScope(p.department, p.category)),
    [report, inScope],
  );
  const idle = useMemo(
    () => scopedIdle.filter((p) => textMatches(p.name, p.code)),
    [scopedIdle, textMatches],
  );
  const idleCapital = useMemo(() => scopedIdle.reduce((s, p) => s + p.tiedCapital, 0), [scopedIdle]);

  /** Piezas sugeridas para volver a tener TARGET_COVER_DAYS de venta. */
  const suggestedOrder = (p: ProductSalesRow) => {
    const dailyRate = p.units / days;
    return Math.max(0, Math.ceil(dailyRate * TARGET_COVER_DAYS - (p.stock ?? 0)));
  };

  // ---- Lectura rápida ----
  const insights = useMemo(() => {
    if (!report || !totals || totals.revenue <= 0) return [];
    const items: Array<{ icon: string; text: React.ReactNode }> = [];

    const urgent = scopeRows.filter(
      (p) => p.stock !== null && p.daysOfCover !== null && p.daysOfCover <= 7,
    );
    if (urgent.length > 0) {
      items.push({
        icon: "⚠️",
        text: (
          <>
            <strong>{urgent.length}</strong> {urgent.length === 1 ? "producto se agota" : "productos se agotan"} en
            menos de 7 días
          </>
        ),
      });
    }

    if (idleCapital > 0) {
      items.push({
        icon: "💤",
        text: (
          <>
            <strong>{mxn(idleCapital)}</strong> de inventario sin ventas en el periodo
          </>
        ),
      });
    }

    const top = scopeRows[0];
    if (top && scopeRows.length >= 3) {
      items.push({
        icon: "🏆",
        text: (
          <>
            <strong>{top.name}</strong> aporta el <strong>{Math.round(top.sharePct)}%</strong> de las ventas
          </>
        ),
      });
    }

    const grower = [...scopeRows]
      .filter((p) => p.prevRevenue > 0 && p.revenue > p.prevRevenue)
      .sort((a, b) => (deltaPct(b.revenue, b.prevRevenue) ?? 0) - (deltaPct(a.revenue, a.prevRevenue) ?? 0))[0];
    if (grower) {
      items.push({
        icon: "📈",
        text: (
          <>
            Mayor crecimiento: <strong>{grower.name}</strong> (+
            {Math.round(deltaPct(grower.revenue, grower.prevRevenue) ?? 0)}%)
          </>
        ),
      });
    }
    return items.slice(0, 3);
  }, [report, totals, scopeRows, idleCapital]);

  if (!isOpen) return null;

  const revenueDelta = totals ? deltaPct(totals.revenue, totals.prevRevenue) : null;
  const unitsDelta = totals ? deltaPct(totals.units, totals.prevUnits) : null;

  const renderDetail = (p: ProductSalesRow) => {
    const detail = details[p.id];
    if (!detail || detail === "loading") return <div className="sbc-detail-state">Cargando detalle…</div>;
    if (detail === "error") {
      return (
        <div className="sbc-detail-state sbc-detail-state--error">
          No se pudo cargar el detalle.{" "}
          <button type="button" className="sbc-link" onClick={() => void loadDetail(p.id)}>
            Reintentar
          </button>
        </div>
      );
    }
    const maxUnits = Math.max(1, ...detail.series.map((s) => s.units));
    const dailyRate = p.units / days;
    return (
      <div className="sbc-detail spb-detail">
        <section className="sbc-detail-col spb-trend">
          <h4>Tendencia {detail.bucketDays > 1 ? "(por semana)" : "(por día)"}</h4>
          <div className="spb-bars" role="img" aria-label="Unidades vendidas por periodo">
            {detail.series.map((s) => (
              <span
                key={s.date}
                className="spb-bar"
                title={`${shortDate(s.date)}: ${qty(s.units)} ${p.unit} · ${mxn(s.revenue)}`}
              >
                <span style={{ height: `${Math.max(s.units > 0 ? 6 : 2, (s.units / maxUnits) * 100)}%` }} />
              </span>
            ))}
          </div>
          <div className="spb-bars-axis">
            <span>{shortDate(detail.series[0]?.date)}</span>
            <span>{shortDate(detail.series[detail.series.length - 1]?.date)}</span>
          </div>
        </section>

        <section className="sbc-detail-col">
          <h4>Rentabilidad</h4>
          <ul className="sbc-list">
            <li>
              <span className="sbc-list-name">Precio promedio</span>
              <strong>{mxn(p.avgPrice)}</strong>
            </li>
            <li>
              <span className="sbc-list-name">Costo actual</span>
              <strong>{p.cost !== null ? mxn(p.cost) : "—"}</strong>
            </li>
            <li>
              <span className="sbc-list-name">Margen</span>
              <strong>{p.margin !== null ? `${mxn(p.margin)} (${Math.round(p.marginPct ?? 0)}%)` : "Sin costo"}</strong>
            </li>
            <li>
              <span className="sbc-list-name">Compras (tickets)</span>
              <strong>{p.tickets}</strong>
            </li>
          </ul>
          {p.cost === null && <p className="sbc-muted">Captura el costo del producto para ver su margen.</p>}
        </section>

        <section className="sbc-detail-col">
          <h4>Inventario</h4>
          {p.stock === null ? (
            <p className="sbc-muted">Este producto no maneja inventario.</p>
          ) : (
            <ul className="sbc-list">
              <li>
                <span className="sbc-list-name">Existencia</span>
                <strong>
                  {qty(p.stock)} {p.unit}
                </strong>
              </li>
              <li>
                <span className="sbc-list-name">Mínimo</span>
                <strong>{qty(p.minStock ?? 0)}</strong>
              </li>
              <li>
                <span className="sbc-list-name">Ritmo de venta</span>
                <strong>{qty(Math.round(dailyRate * 10) / 10)} /día</strong>
              </li>
              <li>
                <span className="sbc-list-name">Alcanza para</span>
                <strong>{p.daysOfCover !== null ? `${qty(Math.round(p.daysOfCover))} días` : "—"}</strong>
              </li>
            </ul>
          )}
          {p.stock !== null && suggestedOrder(p) > 0 && (
            <div className="sbc-credit-chip">
              🛒 Sugerido pedir {suggestedOrder(p)} {p.unit} (para {TARGET_COVER_DAYS} días)
            </div>
          )}
        </section>

        <section className="sbc-detail-col">
          <h4>Quién lo compra</h4>
          {detail.topClients.length === 0 ? (
            <p className="sbc-muted">Sin clientes identificados.</p>
          ) : (
            <ul className="sbc-list">
              {detail.topClients.map((c) => (
                <li key={c.name}>
                  <span className="sbc-list-name" title={c.name}>{c.name}</span>
                  <span className="sbc-list-meta">{qty(c.units)} {p.unit}</span>
                  <strong>{mxn(c.revenue)}</strong>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    );
  };

  return (
    <div className="sbc-overlay" onClick={onClose} role="presentation">
      <div
        className="sbc-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="spb-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sbc-header">
          <h2 id="spb-title" className="sbc-title">📦 Ventas por Productos</h2>
          <button className="sbc-close" onClick={onClose} aria-label="Cerrar">
            <IoClose size={24} />
          </button>
        </div>

        <div className="sbc-body">
          <div className="sbc-filters">
            <div className="sbc-chips" role="group" aria-label="Periodo">
              {RANGES.map((r) => (
                <button
                  key={r.key}
                  type="button"
                  className={`sbc-chip ${range === r.key ? "sbc-chip--active" : ""}`}
                  onClick={() => pickRange(r.key)}
                >
                  {r.label}
                </button>
              ))}
            </div>
            <div className="sbc-dates">
              <input type="date" value={start} max={end} onChange={(e) => changeDate("start", e.target.value)} aria-label="Desde" />
              <span aria-hidden>→</span>
              <input type="date" value={end} min={start} onChange={(e) => changeDate("end", e.target.value)} aria-label="Hasta" />
            </div>
            <input
              type="search"
              className="sbc-search"
              placeholder="🔍 Buscar producto o código…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          {report && departmentChips.length > 0 && (
            <div className="spb-scope" aria-label="Filtros por departamento y categoría">
              <div className="spb-scope-row">
                <span className="spb-scope-label">Departamento</span>
                <div className="spb-scope-chips" role="group" aria-label="Departamento">
                  <button
                    type="button"
                    className={`spb-chip ${!department ? "spb-chip--active" : ""}`}
                    onClick={() => pickDepartment("")}
                  >
                    Todos
                  </button>
                  {departmentChips.map((d) => (
                    <button
                      key={d.name}
                      type="button"
                      className={`spb-chip ${department === d.name ? "spb-chip--active" : ""}`}
                      onClick={() => pickDepartment(d.name)}
                      title={`${d.products} productos · ${mxn(d.revenue)}`}
                    >
                      {d.icon ? <span aria-hidden>{d.icon}</span> : null}
                      <span className="spb-chip-name">{d.name}</span>
                      <span className="spb-chip-amount">{mxn(d.revenue)}</span>
                    </button>
                  ))}
                </div>
              </div>
              {categoryChips.length > 1 && (
                <div className="spb-scope-row">
                  <span className="spb-scope-label">Categoría</span>
                  <div className="spb-scope-chips" role="group" aria-label="Categoría">
                    <button
                      type="button"
                      className={`spb-chip spb-chip--sub ${!category ? "spb-chip--active" : ""}`}
                      onClick={() => pickCategory("")}
                    >
                      {department ? `Todas de ${department}` : "Todas"}
                    </button>
                    {categoryChips.map((c) => (
                      <button
                        key={c.name}
                        type="button"
                        className={`spb-chip spb-chip--sub ${category === c.name ? "spb-chip--active" : ""}`}
                        onClick={() => pickCategory(c.name)}
                        title={`${c.products} productos · ${mxn(c.revenue)}`}
                      >
                        <span className="spb-chip-name">{c.name}</span>
                        <span className="spb-chip-amount">{mxn(c.revenue)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {(department || category) && (
                <div className="spb-scope-active">
                  Mostrando: <strong>{[department, category].filter(Boolean).join(" › ")}</strong>
                  <button
                    type="button"
                    className="sbc-link"
                    onClick={() => {
                      setDepartment("");
                      setCategory("");
                    }}
                  >
                    Quitar filtros
                  </button>
                </div>
              )}
            </div>
          )}

          {error ? (
            <div className="sbc-empty sbc-empty--error">
              {error}{" "}
              <button type="button" className="sbc-link" onClick={() => void load(start, end)}>
                Reintentar
              </button>
            </div>
          ) : !report || !totals ? (
            <div className="sbc-empty">Cargando reporte…</div>
          ) : (
            <>
              {/* KPIs */}
              <div className={`sbc-kpis ${loading ? "sbc-kpis--loading" : ""}`}>
                <div className="sbc-kpi">
                  <span className="sbc-kpi-label">Ventas del periodo</span>
                  <span className="sbc-kpi-value">{mxn(totals.revenue)}</span>
                  <span className="sbc-kpi-sub">
                    <ReportDelta pct={revenueDelta} /> {revenueDelta !== null ? "vs periodo anterior" : "sin periodo anterior"}
                  </span>
                </div>
                <div className="sbc-kpi">
                  <span className="sbc-kpi-label">Unidades · Productos</span>
                  <span className="sbc-kpi-value">
                    {qty(totals.units)} <small>·</small> {totals.products}
                  </span>
                  <span className="sbc-kpi-sub">
                    <ReportDelta pct={unitsDelta} /> {unitsDelta !== null ? "unidades vs anterior" : ""}
                  </span>
                </div>
                <div className="sbc-kpi">
                  <span className="sbc-kpi-label">Margen estimado</span>
                  <span className="sbc-kpi-value">
                    {totals.marginPct !== null ? `${Math.round(totals.marginPct)}%` : "—"}{" "}
                    <small>{totals.marginPct !== null ? mxn(totals.marginAmount) : ""}</small>
                  </span>
                  <span className="sbc-kpi-sub" title="Usa el costo actual de cada producto">
                    {totals.costCoveragePct}% de la venta tiene costo registrado
                  </span>
                </div>
                <div className="sbc-kpi">
                  <span className="sbc-kpi-label">Productos clase A</span>
                  <span className="sbc-kpi-value">
                    {totals.classACount} <small>de {totals.products}</small>
                  </span>
                  <span className="sbc-kpi-sub">generan ~80% de la venta</span>
                </div>
              </div>

              {insights.length > 0 && (
                <div className="sbc-insights">
                  {insights.map((item, i) => (
                    <div key={i} className="sbc-insight">
                      <span aria-hidden>{item.icon}</span>
                      <span>{item.text}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Vista + opciones */}
              <div className="sbc-toolbar">
                <div className="sbc-segment" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={view === "ranking"}
                    className={`sbc-segment-btn ${view === "ranking" ? "sbc-segment-btn--active" : ""}`}
                    onClick={() => setView("ranking")}
                  >
                    Ranking <span className="sbc-count">{ranking.length}</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={view === "stock"}
                    className={`sbc-segment-btn ${view === "stock" ? "sbc-segment-btn--active" : ""}`}
                    onClick={() => setView("stock")}
                  >
                    Por agotarse{" "}
                    <span className={`sbc-count ${needsStock.length > 0 ? "sbc-count--warn" : ""}`}>
                      {needsStock.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={view === "idle"}
                    className={`sbc-segment-btn ${view === "idle" ? "sbc-segment-btn--active" : ""}`}
                    onClick={() => setView("idle")}
                  >
                    Sin movimiento <span className="sbc-count">{scopedIdle.length}</span>
                  </button>
                </div>
                {view === "ranking" && (
                  <select className="sbc-select" value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Ordenar por">
                    {SORTS.map((s) => (
                      <option key={s.key} value={s.key}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                )}
                {view === "stock" && (
                  <div className="sbc-chips" role="group" aria-label="Cobertura">
                    {COVER_OPTIONS.map((d) => (
                      <button
                        key={d}
                        type="button"
                        className={`sbc-chip ${coverDays === d ? "sbc-chip--active" : ""}`}
                        onClick={() => setCoverDays(d)}
                      >
                        ≤ {d} días
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="sbc-list-wrap">
                {view === "ranking" &&
                  (ranking.length === 0 ? (
                    <div className="sbc-empty">
                      {search || department || category ? "Ningún producto coincide con el filtro." : "No hay ventas en este periodo."}
                    </div>
                  ) : (
                    ranking.map((p, index) => {
                      const open = expanded === p.id;
                      const cover = p.daysOfCover;
                      return (
                        <div key={p.id} className={`sbc-row ${open ? "sbc-row--open" : ""}`}>
                          <button
                            type="button"
                            className="sbc-row-main spb-row-main"
                            aria-expanded={open}
                            onClick={() => toggleRow(p.id)}
                          >
                            <span className={`sbc-rank ${index < 3 && sort === "revenue" ? "sbc-rank--top" : ""}`}>
                              {index + 1}
                            </span>
                            <span className="sbc-who">
                              <span className="sbc-name" title={p.name}>
                                <span className={`spb-abc spb-abc--${p.abc}`} title="Clase ABC por ingreso">
                                  {p.abc}
                                </span>
                                {p.name}
                                {cover !== null && cover <= 7 && (
                                  <span className="sbc-flag" title="Cobertura de inventario">
                                    ⏳ {qty(Math.round(cover))} d
                                  </span>
                                )}
                              </span>
                              <span className="sbc-meta">
                                {[p.code, p.category].filter(Boolean).join(" · ")}
                                {p.marginPct !== null && ` · margen ${Math.round(p.marginPct)}%`}
                                {p.stock !== null && ` · stock ${qty(p.stock)}`}
                              </span>
                            </span>
                            <span className="sbc-share" aria-label={`${p.sharePct}% de las ventas`}>
                              <span className="sbc-share-bar">
                                <span style={{ width: `${(p.revenue / maxRevenue) * 100}%` }} />
                              </span>
                              <span className="sbc-share-pct">{Math.round(p.sharePct)}%</span>
                            </span>
                            <span className="spb-units">
                              {qty(p.units)} <small>{p.unit}</small>
                            </span>
                            <span className="sbc-amount">{mxn(p.revenue)}</span>
                            <span className="sbc-delta-cell">
                              <ReportDelta pct={deltaPct(p.revenue, p.prevRevenue)} isNew={p.prevRevenue === 0} />
                            </span>
                            <span className="sbc-chevron" aria-hidden>{open ? "▴" : "▾"}</span>
                          </button>
                          {open && renderDetail(p)}
                        </div>
                      );
                    })
                  ))}

                {view === "stock" &&
                  (needsStock.length === 0 ? (
                    <div className="sbc-empty">
                      {search || department || category
                        ? "Ningún producto coincide con el filtro."
                        : `🎉 Ningún producto se agota en ${coverDays} días o menos.`}
                    </div>
                  ) : (
                    <>
                      <p className="sbc-risk-note">
                        Cobertura = existencia ÷ ritmo de venta del periodo. Productos con inventario que se agotan en{" "}
                        {coverDays} días o menos, o que están en su mínimo.
                      </p>
                      {needsStock.map((p, index) => {
                        const suggestion = suggestedOrder(p);
                        const critical = p.daysOfCover !== null && p.daysOfCover <= 3;
                        return (
                          <div key={p.id} className="sbc-row sbc-row--risk">
                            <div className="sbc-row-main sbc-row-main--static spb-stock-row">
                              <span className="sbc-rank">{index + 1}</span>
                              <span className="sbc-who">
                                <span className="sbc-name" title={p.name}>{p.name}</span>
                                <span className="sbc-meta">
                                  {[p.code, p.category].filter(Boolean).join(" · ")} · vende{" "}
                                  {qty(Math.round((p.units / days) * 10) / 10)} {p.unit}/día · mínimo {qty(p.minStock ?? 0)}
                                </span>
                              </span>
                              <span className="spb-stock">
                                {qty(p.stock ?? 0)} <small>{p.unit}</small>
                              </span>
                              <span className={`spb-cover ${critical ? "spb-cover--critical" : "spb-cover--warn"}`}>
                                {p.daysOfCover !== null ? `${qty(Math.round(p.daysOfCover))} días` : "En mínimo"}
                              </span>
                              <span className="spb-suggest">
                                {suggestion > 0 ? (
                                  <>
                                    🛒 Pedir <strong>{suggestion}</strong> {p.unit}
                                  </>
                                ) : (
                                  "—"
                                )}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </>
                  ))}

                {view === "idle" &&
                  (idle.length === 0 ? (
                    <div className="sbc-empty">
                      {search || department || category ? "Ningún producto coincide con el filtro." : "🎉 Todo el inventario tuvo ventas."}
                    </div>
                  ) : (
                    <>
                      <p className="sbc-risk-note">
                        Productos con existencia que no se vendieron del {shortDate(report.period.start)} al{" "}
                        {shortDate(report.period.end)}. Capital inmovilizado: <strong>{mxn(idleCapital)}</strong>
                        {scopedIdle.length >= 100 ? " (top 100)" : ""}.
                      </p>
                      {idle.map((p, index) => (
                        <div key={p.id} className="sbc-row sbc-row--risk">
                          <div className="sbc-row-main sbc-row-main--static spb-idle-row">
                            <span className="sbc-rank">{index + 1}</span>
                            <span className="sbc-who">
                              <span className="sbc-name" title={p.name}>{p.name}</span>
                              <span className="sbc-meta">
                                {[p.code, p.category].filter(Boolean).join(" · ")} · última venta{" "}
                                {daysAgoLabel(p.lastSale, "nunca")}
                              </span>
                            </span>
                            <span className="spb-stock">
                              {qty(p.stock)} <small>en stock</small>
                            </span>
                            <span className="sbc-amount spb-tied">{p.tiedCapital > 0 ? mxn(p.tiedCapital) : "—"}</span>
                          </div>
                        </div>
                      ))}
                    </>
                  ))}
              </div>
            </>
          )}
        </div>

        <div className="sbc-footer">
          {report && (
            <span className="sbc-footer-note">
              Sin ventas canceladas · neto de devoluciones · margen con el costo actual · {report.period.days}{" "}
              {report.period.days === 1 ? "día" : "días"} vs {report.period.days} previos
            </span>
          )}
          <button className="sbc-btn-close" onClick={onClose}>
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
};

export default SalesByProductModal;
