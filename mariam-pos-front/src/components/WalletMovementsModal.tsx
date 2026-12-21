import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  getWalletMovements,
  isWalletApiError,
  type WalletHolder,
  type WalletMovement,
  type WalletMovementType,
  type WalletPagination,
} from "../api/wallet";
import "../styles/components/walletsModal.css";

interface WalletMovementsModalProps {
  holder: WalletHolder;
  onClose: () => void;
}

const PAGE_SIZE = 10;
const PERIODS = [7, 30, 90] as const;

const money = (n: number) =>
  "$" + n.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const MOVE_LABELS: Record<WalletMovementType, { label: string; tone: "in" | "out" | "neutral" }> = {
  ASSIGN: { label: "Saldo asignado", tone: "in" },
  SPEND: { label: "Compra", tone: "out" },
  REFUND: { label: "Devolución", tone: "in" },
  REVERSAL: { label: "Reversa", tone: "in" },
  ADJUST: { label: "Ajuste", tone: "neutral" },
};

const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString("es-MX", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });

/**
 * Movimientos de un monedero en una ventana aparte. Solo carga el último mes
 * (7 / 30 / 90 días a elección) y de 10 en 10, para que la consulta sea rápida.
 */
const WalletMovementsModal: React.FC<WalletMovementsModalProps> = ({ holder, onClose }) => {
  const [days, setDays] = useState<number>(30);
  const [moves, setMoves] = useState<WalletMovement[]>([]);
  const [pagination, setPagination] = useState<WalletPagination | null>(null);
  const [balance, setBalance] = useState<number | null>(holder.balance);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(
    async (period: number, page: number, append: boolean) => {
      const current = ++seq.current;
      setLoading(true);
      setError(null);
      try {
        const result = await getWalletMovements(holder.userId, { days: period, page, pageSize: PAGE_SIZE });
        if (current !== seq.current) return;
        setMoves((prev) => (append ? [...prev, ...result.data] : result.data));
        setPagination(result.pagination);
        setBalance(result.balance);
      } catch (err) {
        if (current === seq.current) {
          setError(isWalletApiError(err) ? err.message : "No se pudieron cargar los movimientos. Intenta de nuevo.");
        }
      } finally {
        if (current === seq.current) setLoading(false);
      }
    },
    [holder.userId],
  );

  useEffect(() => {
    void load(days, 1, false);
  }, [days, load]);

  // Esc cierra solo esta ventana (se captura antes que el Esc de la lista).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const changePeriod = (period: number) => {
    if (period === days) return;
    setMoves([]);
    setPagination(null);
    setDays(period);
  };

  const hasMore = !!pagination && pagination.page < pagination.totalPages;

  return (
    <div
      className="wlt-overlay wlt-overlay--top"
      onClick={(e) => {
        // No dejar que el clic llegue a la lista de monederos (se cerraría también).
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        className="wlt-modal wlt-modal--movements"
        role="dialog"
        aria-modal="true"
        aria-label={`Movimientos de ${holder.name}`}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="wlt-header">
          <div>
            <h2>Movimientos</h2>
            <p>
              {holder.name} · •••• {holder.cardLast4}
            </p>
          </div>
          <button type="button" className="wlt-close" onClick={onClose} aria-label="Cerrar">
            ✕
          </button>
        </header>

        <div className="wlt-mov-bar">
          <div className="wlt-mov-balance">
            <span>Saldo actual</span>
            <strong>{balance == null ? "—" : money(balance)}</strong>
          </div>
          <div className="wlt-periods" role="group" aria-label="Periodo">
            {PERIODS.map((p) => (
              <button
                key={p}
                type="button"
                className={`wlt-period ${days === p ? "wlt-period--active" : ""}`}
                onClick={() => changePeriod(p)}
              >
                {p} días
              </button>
            ))}
          </div>
        </div>

        <div className="wlt-body wlt-body--padded">
          {error ? (
            <div className="wlt-state wlt-state--error">
              <p>{error}</p>
              <button type="button" className="wlt-chip" onClick={() => void load(days, 1, false)}>
                Reintentar
              </button>
            </div>
          ) : loading && moves.length === 0 ? (
            <div className="wlt-state">Cargando movimientos…</div>
          ) : moves.length === 0 ? (
            <div className="wlt-state">Sin movimientos en los últimos {days} días.</div>
          ) : (
            <ul className="wlt-moves">
              {moves.map((m) => {
                const info = MOVE_LABELS[m.type] ?? { label: m.type, tone: "neutral" as const };
                const detail = [m.branch, m.saleFolio ? `Folio ${m.saleFolio}` : m.reference].filter(Boolean).join(" · ");
                return (
                  <li key={m.id} className="wlt-move">
                    <span className="wlt-move-date">{formatDateTime(m.createdAt)}</span>
                    <span className={`wlt-move-type wlt-move-type--${info.tone}`}>{info.label}</span>
                    <span className="wlt-move-ref">
                      <span>{detail || "—"}</span>
                      {m.note && (
                        <span className="wlt-move-note" title={m.note}>
                          Motivo: {m.note}
                        </span>
                      )}
                    </span>
                    <strong className={`wlt-move-amount ${m.amount < 0 ? "wlt-neg" : "wlt-pos"}`}>
                      {m.amount < 0 ? "−" : "+"}
                      {money(Math.abs(m.amount))}
                    </strong>
                    <span className="wlt-move-after">Saldo {money(m.balanceAfter)}</span>
                  </li>
                );
              })}
            </ul>
          )}

          {hasMore && pagination && (
            <button type="button" className="wlt-more" disabled={loading} onClick={() => void load(days, pagination.page + 1, true)}>
              {loading ? "Cargando…" : `Ver más (${moves.length} de ${pagination.total})`}
            </button>
          )}
        </div>

        <footer className="wlt-footer">
          <span className="wlt-muted">
            {pagination ? `${pagination.total} ${pagination.total === 1 ? "movimiento" : "movimientos"} en los últimos ${days} días` : ""}
          </span>
          <button type="button" className="wlt-chip" onClick={onClose}>
            Cerrar
          </button>
        </footer>
      </div>
    </div>
  );
};

export default WalletMovementsModal;
