import React, { useCallback, useEffect, useRef, useState } from "react";
import { isWalletApiError, listWalletHolders, type WalletHolder, type WalletHolderList } from "../api/wallet";
import WalletMovementsModal from "./WalletMovementsModal";
import "../styles/components/walletsModal.css";

interface WalletsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const PAGE_SIZE = 20;

const money = (n: number) =>
  "$" + n.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** "Hoy", "Ayer", "Hace 5 días" o la fecha corta si ya pasó un mes. */
function relativeDay(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const days = Math.round((startOfDay(new Date()) - startOfDay(date)) / 86_400_000);
  if (days <= 0) return "Hoy";
  if (days === 1) return "Ayer";
  if (days < 30) return `Hace ${days} días`;
  return date.toLocaleDateString("es-MX", { day: "2-digit", month: "short", year: "numeric" });
}

const errorText = (error: unknown) =>
  isWalletApiError(error) ? error.message : "No se pudo consultar la tienda online. Intenta de nuevo.";

/**
 * Monedero electrónico: lista de quienes tienen monedero con su saldo (consulta a la
 * tienda online). Los monederos del personal (admin / super admin) no muestran saldo
 * ni movimientos. Los movimientos se abren en una ventana aparte, solo del último mes.
 */
const WalletsModal: React.FC<WalletsModalProps> = ({ isOpen, onClose }) => {
  const [term, setTerm] = useState("");
  const [search, setSearch] = useState("");
  const [onlyWithBalance, setOnlyWithBalance] = useState(false);
  const [page, setPage] = useState(1);
  const [list, setList] = useState<WalletHolderList | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [movementsFor, setMovementsFor] = useState<WalletHolder | null>(null);
  const listSeq = useRef(0);

  // Búsqueda con espera corta: no consulta en cada tecla.
  useEffect(() => {
    const t = window.setTimeout(() => {
      setSearch(term.trim());
      setPage(1);
    }, 350);
    return () => window.clearTimeout(t);
  }, [term]);

  const load = useCallback(async () => {
    const seq = ++listSeq.current;
    setLoading(true);
    setError(null);
    try {
      const result = await listWalletHolders({
        search,
        page,
        pageSize: PAGE_SIZE,
        withBalance: onlyWithBalance,
      });
      if (seq === listSeq.current) setList(result);
    } catch (err) {
      if (seq === listSeq.current) setError(errorText(err));
    } finally {
      if (seq === listSeq.current) setLoading(false);
    }
  }, [search, page, onlyWithBalance]);

  useEffect(() => {
    if (isOpen) void load();
  }, [isOpen, load]);

  useEffect(() => {
    if (!isOpen) setMovementsFor(null);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const pagination = list?.pagination;
  const summary = list?.summary;

  const statusBadge = (h: WalletHolder) => {
    if (!h.isActive) return <span className="wlt-badge wlt-badge--off">Inactivo</span>;
    if (!h.hasPin) return <span className="wlt-badge wlt-badge--warn">Sin NIP</span>;
    return <span className="wlt-badge wlt-badge--ok">Activo</span>;
  };

  return (
    <div className="wlt-overlay" onClick={onClose}>
      <div className="wlt-modal" role="dialog" aria-modal="true" aria-label="Monedero electrónico" onClick={(e) => e.stopPropagation()}>
        <header className="wlt-header">
          <div>
            <h2>👛 Monedero electrónico</h2>
            <p>Clientes con monedero y su saldo, consultado en la tienda online.</p>
          </div>
          <button type="button" className="wlt-close" onClick={onClose} aria-label="Cerrar">
            ✕
          </button>
        </header>

        <div className="wlt-kpis">
          <div className="wlt-kpi">
            <span>Monederos</span>
            <strong>{summary ? summary.wallets : "—"}</strong>
          </div>
          <div className="wlt-kpi">
            <span>Con saldo</span>
            <strong>{summary ? summary.withBalance : "—"}</strong>
          </div>
          <div className="wlt-kpi wlt-kpi--main">
            <span>Saldo total de clientes</span>
            <strong>{summary ? money(summary.totalBalance) : "—"}</strong>
          </div>
        </div>

        <div className="wlt-toolbar">
          <input
            className="wlt-search"
            placeholder="Buscar por nombre, correo o teléfono…"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            autoFocus
          />
          <button
            type="button"
            className={`wlt-chip ${onlyWithBalance ? "wlt-chip--active" : ""}`}
            onClick={() => {
              setOnlyWithBalance((v) => !v);
              setPage(1);
            }}
          >
            Solo con saldo
          </button>
          <button type="button" className="wlt-chip" onClick={() => void load()} disabled={loading} title="Volver a consultar">
            ↻ Actualizar
          </button>
        </div>

        <div className="wlt-body">
          {error ? (
            <div className="wlt-state wlt-state--error">
              <p>{error}</p>
              <button type="button" className="wlt-chip" onClick={() => void load()}>
                Reintentar
              </button>
            </div>
          ) : !list && loading ? (
            <div className="wlt-state">Consultando la tienda online…</div>
          ) : list && list.data.length === 0 ? (
            <div className="wlt-state">No se encontraron monederos con esos filtros.</div>
          ) : (
            <table className={`wlt-table ${loading ? "wlt-table--loading" : ""}`}>
              <thead>
                <tr>
                  <th>Cliente</th>
                  <th>Tarjeta</th>
                  <th className="wlt-th-right">Saldo</th>
                  <th>Último movimiento</th>
                  <th>Estado</th>
                  <th className="wlt-th-right">Movimientos</th>
                </tr>
              </thead>
              <tbody>
                {list?.data.map((h) => (
                  <tr key={h.userId} className={`wlt-row ${h.restricted ? "wlt-row--restricted" : ""}`}>
                    <td>
                      <div className="wlt-name">
                        <div>
                          <strong>{h.name}</strong>
                          {h.phone && <small>{h.phone}</small>}
                        </div>
                      </div>
                    </td>
                    <td className="wlt-card">•••• {h.cardLast4}</td>
                    <td className="wlt-th-right">
                      {h.restricted || h.balance == null ? (
                        <span className="wlt-lock" title="Monedero del personal: no se muestra saldo">
                          🔒 Reservado
                        </span>
                      ) : (
                        <strong className={h.balance > 0 ? "wlt-balance" : "wlt-balance wlt-balance--zero"}>
                          {money(h.balance)}
                        </strong>
                      )}
                    </td>
                    <td className="wlt-muted">{h.restricted ? "—" : relativeDay(h.lastMovementAt)}</td>
                    <td>{statusBadge(h)}</td>
                    <td className="wlt-th-right">
                      {h.restricted ? (
                        <span className="wlt-muted">—</span>
                      ) : (
                        <button type="button" className="wlt-action" onClick={() => setMovementsFor(h)}>
                          Movimientos
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <footer className="wlt-footer">
          <span className="wlt-muted">
            {pagination
              ? `${pagination.total} ${pagination.total === 1 ? "monedero" : "monederos"} · Los de administradores no muestran saldo`
              : ""}
          </span>
          <div className="wlt-pager">
            <button type="button" disabled={!pagination || page <= 1 || loading} onClick={() => setPage((p) => Math.max(1, p - 1))} aria-label="Página anterior">
              ‹
            </button>
            <span>{pagination ? `${pagination.page} / ${pagination.totalPages}` : "—"}</span>
            <button
              type="button"
              disabled={!pagination || page >= pagination.totalPages || loading}
              onClick={() => setPage((p) => p + 1)}
              aria-label="Página siguiente"
            >
              ›
            </button>
          </div>
        </footer>
      </div>

      {movementsFor && <WalletMovementsModal holder={movementsFor} onClose={() => setMovementsFor(null)} />}
    </div>
  );
};

export default WalletsModal;
