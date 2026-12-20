import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IoClose } from "react-icons/io5";
import {
  getClientSalesDetail,
  getClientSalesReport,
  type ClientSalesDetail,
  type ClientSalesReport,
  type ClientSalesRow,
} from "../api/sales";
import ReportDelta from "./ReportDelta";
import {
  daysAgoLabel,
  deltaPct,
  mxn,
  rangeDates,
  shortDate,
} from "../utils/reportFormat";
import "../styles/components/salesByClientModal.css";

interface SalesByClientModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type RangeKey = "day" | "week" | "month" | "prevMonth" | "custom";
type SortKey = "revenue" | "tickets" | "avgTicket" | "lastPurchase" | "growth";
type View = "ranking" | "risk";

const RANGES: Array<{ key: Exclude<RangeKey, "custom">; label: string }> = [
  { key: "day", label: "Hoy" },
  { key: "week", label: "7 días" },
  { key: "month", label: "Este mes" },
  { key: "prevMonth", label: "Mes anterior" },
];

const SORTS: Array<{ key: SortKey; label: string }> = [
  { key: "revenue", label: "Más ventas" },
  { key: "tickets", label: "Más compras" },
  { key: "avgTicket", label: "Ticket promedio" },
  { key: "growth", label: "Mayor crecimiento" },
  { key: "lastPurchase", label: "Compra más reciente" },
];

const SalesByClientModal: React.FC<SalesByClientModalProps> = ({ isOpen, onClose }) => {
  const initial = rangeDates("week");
  const [range, setRange] = useState<RangeKey>("week");
  const [start, setStart] = useState(initial.start);
  const [end, setEnd] = useState(initial.end);
  const [report, setReport] = useState<ClientSalesReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [view, setView] = useState<View>("ranking");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SortKey>("revenue");
  const [includeGeneral, setIncludeGeneral] = useState(false);

  const [expanded, setExpanded] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, ClientSalesDetail | "loading" | "error">>({});
  const requestId = useRef(0);

  const load = useCallback(async (from: string, to: string) => {
    if (!from || !to || from > to) return;
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    try {
      const data = await getClientSalesReport({ start: from, end: to });
      if (id !== requestId.current) return;
      setReport(data);
      setExpanded(null);
      setDetails({});
    } catch (err) {
      if (id !== requestId.current) return;
      console.error("Error cargando ventas por cliente:", err);
      setError("No se pudo cargar el reporte. Intenta de nuevo.");
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, []);

  // Carga inicial al abrir.
  useEffect(() => {
    if (!isOpen) return;
    void load(start, end);
    // Solo al abrir; los cambios de rango llaman a load explícitamente.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // Esc cierra.
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  const pickRange = (key: Exclude<RangeKey, "custom">) => {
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

  const loadDetail = async (name: string) => {
    setDetails((prev) => ({ ...prev, [name]: "loading" }));
    try {
      const data = await getClientSalesDetail({ name, start, end });
      setDetails((prev) => ({ ...prev, [name]: data }));
    } catch (err) {
      console.error("Error cargando detalle del cliente:", err);
      setDetails((prev) => ({ ...prev, [name]: "error" }));
    }
  };

  const toggleRow = (name: string) => {
    if (expanded === name) {
      setExpanded(null);
      return;
    }
    setExpanded(name);
    if (details[name] && details[name] !== "error") return;
    void loadDetail(name);
  };

  const totals = report?.totals;

  // ---- Ranking filtrado y ordenado ----
  const ranking = useMemo(() => {
    if (!report) return [];
    const term = search.trim().toLowerCase();
    const rows = report.clients.filter(
      (c) => (includeGeneral || !c.isGeneral) && (!term || c.name.toLowerCase().includes(term)),
    );
    const growth = (c: ClientSalesRow) => deltaPct(c.revenue, c.prevRevenue) ?? -Infinity;
    const sorters: Record<SortKey, (a: ClientSalesRow, b: ClientSalesRow) => number> = {
      revenue: (a, b) => b.revenue - a.revenue,
      tickets: (a, b) => b.tickets - a.tickets,
      avgTicket: (a, b) => b.avgTicket - a.avgTicket,
      growth: (a, b) => growth(b) - growth(a),
      lastPurchase: (a, b) =>
        new Date(b.lastPurchase ?? 0).getTime() - new Date(a.lastPurchase ?? 0).getTime(),
    };
    return [...rows].sort(sorters[sort]);
  }, [report, search, includeGeneral, sort]);

  const atRisk = useMemo(() => {
    if (!report) return [];
    const term = search.trim().toLowerCase();
    return report.atRisk.filter((c) => !term || c.name.toLowerCase().includes(term));
  }, [report, search]);

  const maxRevenue = useMemo(
    () => Math.max(1, ...ranking.map((c) => c.revenue)),
    [ranking],
  );

  // ---- KPIs e insights ----
  const insights = useMemo(() => {
    if (!report || !totals || totals.revenue <= 0) return [];
    const items: Array<{ icon: string; text: React.ReactNode }> = [];
    const identified = report.clients.filter((c) => !c.isGeneral).sort((a, b) => b.revenue - a.revenue);

    if (identified.length >= 3) {
      const top5 = identified.slice(0, 5).reduce((s, c) => s + c.revenue, 0);
      items.push({
        icon: "🎯",
        text: (
          <>
            Tus {Math.min(5, identified.length)} mejores clientes concentran{" "}
            <strong>{Math.round((top5 / totals.revenue) * 100)}%</strong> de las ventas
          </>
        ),
      });
    }

    if (report.atRisk.length > 0) {
      const lost = report.atRisk.reduce((s, c) => s + c.prevRevenue, 0);
      items.push({
        icon: "⚠️",
        text: (
          <>
            <strong>{report.atRisk.length}</strong>{" "}
            {report.atRisk.length === 1 ? "cliente dejó" : "clientes dejaron"} de comprar (compraban{" "}
            {mxn(lost)} antes)
          </>
        ),
      });
    }

    const grower = [...identified]
      .filter((c) => c.prevRevenue > 0 && c.revenue > c.prevRevenue)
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

    const generalShare = (totals.generalRevenue / totals.revenue) * 100;
    if (generalShare >= 50) {
      items.push({
        icon: "👤",
        text: (
          <>
            <strong>{Math.round(generalShare)}%</strong> de las ventas no tiene cliente identificado
          </>
        ),
      });
    }
    return items.slice(0, 3);
  }, [report, totals]);

  if (!isOpen) return null;

  const revenueDelta = totals ? deltaPct(totals.revenue, totals.prevRevenue) : null;
  const prevAvg = totals && totals.prevTickets > 0 ? totals.prevRevenue / totals.prevTickets : 0;
  const avgDelta = totals ? deltaPct(totals.avgTicket, prevAvg) : null;
  const identifiedPct =
    totals && totals.revenue > 0 ? Math.round((totals.identifiedRevenue / totals.revenue) * 100) : 0;
  const top5Pct = (() => {
    if (!report || !totals || totals.revenue <= 0) return 0;
    const top5 = report.clients
      .filter((c) => !c.isGeneral)
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 5)
      .reduce((s, c) => s + c.revenue, 0);
    return Math.round((top5 / totals.revenue) * 100);
  })();

  const renderDetail = (name: string, row?: ClientSalesRow) => {
    const detail = details[name];
    if (!detail || detail === "loading") return <div className="sbc-detail-state">Cargando detalle…</div>;
    if (detail === "error") {
      return (
        <div className="sbc-detail-state sbc-detail-state--error">
          No se pudo cargar el detalle.{" "}
          <button type="button" className="sbc-link" onClick={() => void loadDetail(name)}>
            Reintentar
          </button>
        </div>
      );
    }
    const mixTotal = detail.paymentMix.reduce((s, m) => s + m.total, 0) || 1;
    return (
      <div className="sbc-detail">
        <section className="sbc-detail-col">
          <h4>Productos favoritos</h4>
          {detail.topProducts.length === 0 ? (
            <p className="sbc-muted">Sin productos registrados.</p>
          ) : (
            <ul className="sbc-list">
              {detail.topProducts.map((p) => (
                <li key={p.name}>
                  <span className="sbc-list-name" title={p.name}>{p.name}</span>
                  <span className="sbc-list-meta">{p.quantity} u</span>
                  <strong>{mxn(p.revenue)}</strong>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="sbc-detail-col">
          <h4>Cómo paga</h4>
          {detail.paymentMix.length === 0 ? (
            <p className="sbc-muted">Sin datos.</p>
          ) : (
            <ul className="sbc-mix">
              {detail.paymentMix.map((m) => (
                <li key={m.method}>
                  <div className="sbc-mix-head">
                    <span>{m.method}</span>
                    <strong>{Math.round((m.total / mixTotal) * 100)}%</strong>
                  </div>
                  <div className="sbc-mix-bar">
                    <span style={{ width: `${(m.total / mixTotal) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="sbc-detail-col">
          <h4>Últimas compras</h4>
          <ul className="sbc-list">
            {detail.recentSales.map((s) => (
              <li key={s.id}>
                <span className="sbc-list-name">{s.folio ? `#${s.folio}` : `#${s.id}`}</span>
                <span className="sbc-list-meta">{shortDate(s.createdAt)}</span>
                <strong>{mxn(s.total)}</strong>
              </li>
            ))}
          </ul>
          {row && row.pendingCredit > 0 && (
            <div className="sbc-credit-chip">💳 Fiado pendiente: {mxn(row.pendingCredit)}</div>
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
        aria-labelledby="sbc-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sbc-header">
          <h2 id="sbc-title" className="sbc-title">📈 Ventas por Clientes</h2>
          <button className="sbc-close" onClick={onClose} aria-label="Cerrar">
            <IoClose size={24} />
          </button>
        </div>

        <div className="sbc-body">
          {/* Periodo */}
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
              <input
                type="date"
                value={start}
                max={end}
                onChange={(e) => changeDate("start", e.target.value)}
                aria-label="Desde"
              />
              <span aria-hidden>→</span>
              <input
                type="date"
                value={end}
                min={start}
                onChange={(e) => changeDate("end", e.target.value)}
                aria-label="Hasta"
              />
            </div>
            <input
              type="search"
              className="sbc-search"
              placeholder="🔍 Buscar cliente…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          {error ? (
            <div className="sbc-empty sbc-empty--error">
              {error}{" "}
              <button type="button" className="sbc-link" onClick={() => void load(start, end)}>
                Reintentar
              </button>
            </div>
          ) : !report ? (
            <div className="sbc-empty">Cargando reporte…</div>
          ) : (
            <>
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

              {/* Vista + orden */}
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
                    aria-selected={view === "risk"}
                    className={`sbc-segment-btn ${view === "risk" ? "sbc-segment-btn--active" : ""}`}
                    onClick={() => setView("risk")}
                  >
                    En riesgo{" "}
                    <span className={`sbc-count ${report.atRisk.length > 0 ? "sbc-count--warn" : ""}`}>
                      {report.atRisk.length}
                    </span>
                  </button>
                </div>
                {view === "ranking" && (
                  <div className="sbc-tools">
                    <label className="sbc-toggle">
                      <input
                        type="checkbox"
                        checked={includeGeneral}
                        onChange={(e) => setIncludeGeneral(e.target.checked)}
                      />
                      <span>Incluir Público en General</span>
                    </label>
                    <select
                      className="sbc-select"
                      value={sort}
                      onChange={(e) => setSort(e.target.value as SortKey)}
                      aria-label="Ordenar por"
                    >
                      {SORTS.map((s) => (
                        <option key={s.key} value={s.key}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Lista */}
              <div className="sbc-list-wrap">
                {view === "ranking" ? (
                  ranking.length === 0 ? (
                    <div className="sbc-empty">
                      {search ? "Ningún cliente coincide con la búsqueda." : "No hay ventas a clientes en este periodo."}
                    </div>
                  ) : (
                    ranking.map((c, index) => {
                      const open = expanded === c.name;
                      const pct = deltaPct(c.revenue, c.prevRevenue);
                      return (
                        <div key={c.name} className={`sbc-row ${open ? "sbc-row--open" : ""}`}>
                          <button
                            type="button"
                            className="sbc-row-main"
                            aria-expanded={open}
                            onClick={() => toggleRow(c.name)}
                          >
                            <span className={`sbc-rank ${index < 3 && sort === "revenue" ? "sbc-rank--top" : ""}`}>
                              {index + 1}
                            </span>
                            <span className="sbc-who">
                              <span className="sbc-name" title={c.name}>
                                {c.isGeneral ? "👤 " : ""}{c.name}
                                {c.pendingCredit > 0 && (
                                  <span className="sbc-flag" title={`Fiado pendiente ${mxn(c.pendingCredit)}`}>
                                    💳 {mxn(c.pendingCredit)}
                                  </span>
                                )}
                              </span>
                              <span className="sbc-meta">
                                {c.tickets} {c.tickets === 1 ? "compra" : "compras"} · ticket {mxn(c.avgTicket)} · última{" "}
                                {daysAgoLabel(c.lastPurchase)}
                              </span>
                            </span>
                            <span className="sbc-share" aria-label={`${c.sharePct}% de las ventas`}>
                              <span className="sbc-share-bar">
                                <span style={{ width: `${(c.revenue / maxRevenue) * 100}%` }} />
                              </span>
                              <span className="sbc-share-pct">{c.sharePct}%</span>
                            </span>
                            <span className="sbc-amount">{mxn(c.revenue)}</span>
                            <span className="sbc-delta-cell">
                              <ReportDelta pct={pct} isNew={c.prevRevenue === 0 && !c.isGeneral} />
                            </span>
                            <span className="sbc-chevron" aria-hidden>{open ? "▴" : "▾"}</span>
                          </button>
                          {open && renderDetail(c.name, c)}
                        </div>
                      );
                    })
                  )
                ) : atRisk.length === 0 ? (
                  <div className="sbc-empty">
                    {search ? "Ningún cliente coincide con la búsqueda." : "🎉 Ningún cliente dejó de comprar."}
                  </div>
                ) : (
                  <>
                    <p className="sbc-risk-note">
                      Compraron el periodo anterior ({shortDate(report.period.prevStart)} –{" "}
                      {shortDate(report.period.prevEnd)}) y no han comprado en este.
                    </p>
                    {atRisk.map((c, index) => (
                      <div key={c.name} className="sbc-row sbc-row--risk">
                        <div className="sbc-row-main sbc-row-main--static">
                          <span className="sbc-rank">{index + 1}</span>
                          <span className="sbc-who">
                            <span className="sbc-name" title={c.name}>
                              {c.name}
                              {c.pendingCredit > 0 && (
                                <span className="sbc-flag" title={`Fiado pendiente ${mxn(c.pendingCredit)}`}>
                                  💳 {mxn(c.pendingCredit)}
                                </span>
                              )}
                            </span>
                            <span className="sbc-meta">
                              Última compra {daysAgoLabel(c.lastPurchase)} ({shortDate(c.lastPurchase)}) ·{" "}
                              {c.prevTickets} {c.prevTickets === 1 ? "compra" : "compras"} antes
                            </span>
                          </span>
                          <span className="sbc-risk-label">Compró antes</span>
                          <span className="sbc-amount">{mxn(c.prevRevenue)}</span>
                        </div>
                      </div>
                    ))}
                  </>
                )}
              </div>
            </>
          )}
        </div>

        <div className="sbc-footer">
          {report && totals ? (
            <div
              className={`sbc-kpis sbc-kpis--footer ${loading ? "sbc-kpis--loading" : ""}`}
              title={`Sin ventas canceladas · neto de devoluciones · ${report.period.days} ${report.period.days === 1 ? "día" : "días"} vs ${report.period.days} previos`}
            >
              <div className="sbc-kpi">
                <span className="sbc-kpi-label">Ventas del periodo</span>
                <span className="sbc-kpi-value">{mxn(totals.revenue)}</span>
                <span className="sbc-kpi-sub">
                  <ReportDelta pct={revenueDelta} /> {revenueDelta !== null ? "vs anterior" : "sin periodo anterior"}
                </span>
              </div>
              <div className="sbc-kpi">
                <span className="sbc-kpi-label">Compras · Ticket prom.</span>
                <span className="sbc-kpi-value">
                  {totals.tickets} <small>·</small> {mxn(totals.avgTicket)}
                </span>
                <span className="sbc-kpi-sub">
                  <ReportDelta pct={avgDelta} /> {avgDelta !== null ? "ticket vs anterior" : ""}
                </span>
              </div>
              <div className="sbc-kpi">
                <span className="sbc-kpi-label">Clientes identificados</span>
                <span className="sbc-kpi-value">
                  {totals.identifiedClients} <small>({identifiedPct}% de ventas)</small>
                </span>
                <div className="sbc-kpi-bar" aria-hidden>
                  <span style={{ width: `${identifiedPct}%` }} />
                </div>
              </div>
              <div className="sbc-kpi">
                <span className="sbc-kpi-label">Concentración Top 5</span>
                <span className="sbc-kpi-value">{top5Pct}%</span>
                <span className="sbc-kpi-sub">de las ventas</span>
              </div>
            </div>
          ) : (
            <span />
          )}
          <button className="sbc-btn-close" onClick={onClose}>
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
};

export default SalesByClientModal;
