import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "../styles/components/cashCountModal.css";

/** Cantidad de piezas por denominación (clave → piezas). */
export type CashCounts = Record<string, number>;

interface Denomination {
  key: string;
  /** Valor en centavos: evita errores de decimales al sumar. */
  cents: number;
  label: string;
}

const BILLS: Denomination[] = [
  { key: "b1000", cents: 100000, label: "$1,000" },
  { key: "b500", cents: 50000, label: "$500" },
  { key: "b200", cents: 20000, label: "$200" },
  { key: "b100", cents: 10000, label: "$100" },
  { key: "b50", cents: 5000, label: "$50" },
  { key: "b20", cents: 2000, label: "$20" },
];

const COINS: Denomination[] = [
  { key: "m20", cents: 2000, label: "$20" },
  { key: "m10", cents: 1000, label: "$10" },
  { key: "m5", cents: 500, label: "$5" },
  { key: "m2", cents: 200, label: "$2" },
  { key: "m1", cents: 100, label: "$1" },
  { key: "m050", cents: 50, label: "50¢" },
];

const MAX_PIECES = 9999;

const money = (cents: number) =>
  "$" +
  (cents / 100).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

interface CashCountModalProps {
  /** Efectivo que el sistema espera en caja (para mostrar la diferencia en vivo). */
  expected: number;
  /** Conteo previo, para reabrir sin perder lo que ya se contó. */
  initialCounts?: CashCounts;
  onApply: (total: number, counts: CashCounts) => void;
  onClose: () => void;
}

/**
 * Ayuda para contar el efectivo del corte: el cajero captura cuántos billetes y
 * monedas hay de cada denominación y el total se calcula solo.
 */
const CashCountModal: React.FC<CashCountModalProps> = ({ expected, initialCounts, onApply, onClose }) => {
  const [counts, setCounts] = useState<CashCounts>(initialCounts ?? {});
  const firstInputRef = useRef<HTMLInputElement>(null);

  const qty = (key: string) => counts[key] ?? 0;
  const setQty = (key: string, value: number) => {
    const safe = Math.min(MAX_PIECES, Math.max(0, Math.floor(Number.isFinite(value) ? value : 0)));
    setCounts((prev) => ({ ...prev, [key]: safe }));
  };

  const { totalCents, billsCents, coinsCents, billPieces, coinPieces } = useMemo(() => {
    const sum = (list: Denomination[]) =>
      list.reduce((acc, d) => acc + d.cents * (counts[d.key] ?? 0), 0);
    const pieces = (list: Denomination[]) => list.reduce((acc, d) => acc + (counts[d.key] ?? 0), 0);
    const bills = sum(BILLS);
    const coins = sum(COINS);
    return {
      totalCents: bills + coins,
      billsCents: bills,
      coinsCents: coins,
      billPieces: pieces(BILLS),
      coinPieces: pieces(COINS),
    };
  }, [counts]);

  const expectedCents = Math.round((expected || 0) * 100);
  const diffCents = totalCents - expectedCents;

  const apply = () => onApply(totalCents / 100, counts);

  // Teclado: Esc cierra solo esta ayuda y Enter aplica el total. Se captura antes
  // que los atajos del modal de cierre de turno para no cerrarlo por accidente.
  const applyRef = useRef(apply);
  applyRef.current = apply;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      } else if (e.key === "Enter") {
        e.preventDefault();
        e.stopImmediatePropagation();
        applyRef.current();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  useEffect(() => {
    const t = window.setTimeout(() => firstInputRef.current?.focus(), 60);
    return () => window.clearTimeout(t);
  }, []);

  const renderRow = (d: Denomination, kind: "bill" | "coin", index: number) => {
    const value = qty(d.key);
    const subtotal = d.cents * value;
    return (
      <div key={d.key} className={`cc-row ${value > 0 ? "cc-row--active" : ""}`}>
        <span className={`cc-piece cc-piece--${kind} cc-piece--${d.key}`} aria-hidden>
          {d.label}
        </span>
        <div className="cc-stepper">
          <button type="button" onClick={() => setQty(d.key, value - 1)} disabled={value <= 0} aria-label={`Quitar uno de ${d.label}`}>
            −
          </button>
          <input
            ref={kind === "bill" && index === 0 ? firstInputRef : undefined}
            type="number"
            inputMode="numeric"
            min={0}
            max={MAX_PIECES}
            value={value === 0 ? "" : value}
            placeholder="0"
            onChange={(e) => setQty(d.key, Number(e.target.value))}
            onFocus={(e) => e.target.select()}
            aria-label={`Cantidad de ${kind === "bill" ? "billetes" : "monedas"} de ${d.label}`}
          />
          <button type="button" onClick={() => setQty(d.key, value + 1)} aria-label={`Agregar uno de ${d.label}`}>
            +
          </button>
        </div>
        <span className="cc-subtotal">{subtotal > 0 ? money(subtotal) : "—"}</span>
      </div>
    );
  };

  const diffClass = diffCents === 0 ? "cc-diff--ok" : diffCents < 0 ? "cc-diff--short" : "cc-diff--over";
  const diffText =
    totalCents === 0
      ? "Captura las piezas para ver la diferencia"
      : diffCents === 0
        ? "✅ Cuadra con lo esperado"
        : diffCents < 0
          ? `Faltan ${money(Math.abs(diffCents))}`
          : `Sobran ${money(diffCents)}`;

  return createPortal(
    <div
      className="cc-overlay"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      role="presentation"
    >
      <div className="cc-modal" role="dialog" aria-modal="true" aria-label="Contar efectivo">
        <header className="cc-header">
          <div>
            <h2>💵 Contar efectivo</h2>
            <p>Escribe cuántos billetes y monedas hay de cada tipo. El total se calcula solo.</p>
          </div>
          <button type="button" className="cc-close" onClick={onClose} aria-label="Cerrar">
            ✕
          </button>
        </header>

        <div className="cc-body">
          <section className="cc-col">
            <div className="cc-col-head">
              <h3>Billetes</h3>
              <span>
                {billPieces} {billPieces === 1 ? "pieza" : "piezas"} · {money(billsCents)}
              </span>
            </div>
            {BILLS.map((d, i) => renderRow(d, "bill", i))}
          </section>

          <section className="cc-col">
            <div className="cc-col-head">
              <h3>Monedas</h3>
              <span>
                {coinPieces} {coinPieces === 1 ? "pieza" : "piezas"} · {money(coinsCents)}
              </span>
            </div>
            {COINS.map((d, i) => renderRow(d, "coin", i))}
          </section>
        </div>

        <footer className="cc-footer">
          <div className="cc-total">
            <span className="cc-total-label">Total contado</span>
            <strong className="cc-total-value">{money(totalCents)}</strong>
            <span className={`cc-diff ${totalCents === 0 ? "" : diffClass}`}>{diffText}</span>
          </div>
          <div className="cc-actions">
            <button type="button" className="cc-btn cc-btn--ghost" onClick={() => setCounts({})} disabled={totalCents === 0}>
              Limpiar
            </button>
            <button type="button" className="cc-btn cc-btn--ghost" onClick={onClose}>
              Cancelar (Esc)
            </button>
            <button type="button" className="cc-btn cc-btn--primary" onClick={apply}>
              Usar este total (Enter)
            </button>
          </div>
        </footer>
      </div>
    </div>,
    document.body,
  );
};

export default CashCountModal;
