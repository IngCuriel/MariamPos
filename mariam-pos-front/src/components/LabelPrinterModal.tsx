import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "react-toastify";
import { getProductsFilters } from "../api/products";
import type { Product } from "../types";
import { buildLabelPdf } from "../utils/labelPdf";
import {
  PAPER,
  PT,
  STYLES,
  buildLabel,
  computeGrid,
  formatPrice,
  isPrintableCode,
  layoutPages,
  slotPosition,
  toLabelItem,
  type LabelItem,
  type LabelStyle,
  type Op,
} from "../utils/labelSheet";
import "../styles/components/labelPrinterModal.css";

interface LabelPrinterModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type Sizes = Record<LabelStyle, { w: number; h: number }>;

interface Persisted {
  queue: LabelItem[];
  style: LabelStyle;
  sizes: Sizes;
  showPrice: boolean;
  guides: boolean;
  startAt: number;
}

const STORAGE_KEY = "mariam.labelPrinter.v1";

const defaultSizes = (): Sizes =>
  STYLES.reduce((acc, s) => ({ ...acc, [s.id]: { w: s.w, h: s.h } }), {} as Sizes);

const SAMPLE_ITEM: LabelItem = {
  id: -1,
  code: "7501234567890",
  name: "Producto de ejemplo",
  price: 49.9,
  qty: 1,
};

/** Color de identificación de cada producto en la vista previa. */
const TINTS = ["#d1fae5", "#fef3c7", "#dbeafe", "#ede9fe", "#fce7f3", "#ffedd5", "#cffafe", "#e2e8f0"];

function loadPersisted(): Persisted {
  const base: Persisted = {
    queue: [],
    style: "adhesive",
    sizes: defaultSizes(),
    showPrice: true,
    guides: true,
    startAt: 1,
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<Persisted>;
    return {
      queue: Array.isArray(parsed.queue)
        ? parsed.queue.filter((i) => i && isPrintableCode(i.code) && i.qty > 0)
        : [],
      style: STYLES.some((s) => s.id === parsed.style) ? (parsed.style as LabelStyle) : base.style,
      sizes: { ...base.sizes, ...(parsed.sizes ?? {}) },
      showPrice: parsed.showPrice ?? base.showPrice,
      guides: parsed.guides ?? base.guides,
      startAt: Math.max(1, Number(parsed.startAt) || 1),
    };
  } catch {
    return base;
  }
}

/** Dibuja las operaciones de una etiqueta como SVG (unidades en mm). */
const OpsSvg: React.FC<{ ops: Op[] }> = ({ ops }) => (
  <>
    {ops.map((op, i) => {
      if (op.k === "rect") {
        return (
          <rect
            key={i}
            x={op.x}
            y={op.y}
            width={op.w}
            height={op.h}
            fill={op.fill ?? "none"}
            stroke={op.stroke}
            strokeWidth={op.sw}
            strokeDasharray={op.dash ? "0.8 0.8" : undefined}
          />
        );
      }
      if (op.k === "line") {
        return (
          <line
            key={i}
            x1={op.x1}
            y1={op.y1}
            x2={op.x2}
            y2={op.y2}
            stroke={op.color}
            strokeWidth={op.sw}
            strokeDasharray={op.dash ? "0.8 0.8" : undefined}
          />
        );
      }
      const flipped = op.rot === 180;
      const anchorOf = { left: "start", center: "middle", right: "end" } as const;
      const flippedAnchor = { left: "end", center: "middle", right: "start" } as const;
      return (
        <text
          key={i}
          x={op.x}
          y={op.y}
          fontSize={op.size * PT}
          fontFamily="Helvetica, Arial, sans-serif"
          fontWeight={op.bold ? 700 : 400}
          fill={op.color}
          textAnchor={flipped ? flippedAnchor[op.align] : anchorOf[op.align]}
          transform={flipped ? `rotate(180 ${op.x} ${op.y})` : undefined}
        >
          {op.text}
        </text>
      );
    })}
  </>
);

const LabelPrinterModal: React.FC<LabelPrinterModalProps> = ({ isOpen, onClose }) => {
  const [initial] = useState<Persisted>(loadPersisted);
  const [queue, setQueue] = useState<LabelItem[]>(initial.queue);
  const [style, setStyle] = useState<LabelStyle>(initial.style);
  const [sizes, setSizes] = useState<Sizes>(initial.sizes);
  const [showPrice, setShowPrice] = useState(initial.showPrice);
  const [guides, setGuides] = useState(initial.guides);
  const [startAt, setStartAt] = useState(initial.startAt);
  const queueRef = useRef<LabelItem[]>(queue);
  queueRef.current = queue;

  const [term, setTerm] = useState("");
  const [results, setResults] = useState<Product[]>([]);
  const [searching, setSearching] = useState(false);
  const [page, setPage] = useState(0);
  const [printedNext, setPrintedNext] = useState<number | null>(null);
  const searchSeq = useRef(0);
  const searchRef = useRef<HTMLInputElement>(null);

  const size = sizes[style];
  const grid = useMemo(() => computeGrid(size.w, size.h), [size.w, size.h]);
  const layout = useMemo(
    () => (grid ? layoutPages(queue, grid.perSheet, startAt) : null),
    [grid, queue, startAt],
  );
  const styleInfo = STYLES.find((s) => s.id === style) ?? STYLES[0];

  // Persistencia: la lista y la configuración sobreviven entre sesiones.
  useEffect(() => {
    const data: Persisted = { queue, style, sizes, showPrice, guides, startAt };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      /* almacenamiento lleno o bloqueado: no es crítico */
    }
  }, [queue, style, sizes, showPrice, guides, startAt]);

  // Cualquier cambio invalida el aviso de "ya imprimí".
  useEffect(() => {
    setPrintedNext(null);
  }, [queue, style, sizes, showPrice, guides]);

  // La posición inicial no puede salirse de la hoja.
  useEffect(() => {
    if (grid && startAt > grid.perSheet) setStartAt(grid.perSheet);
  }, [grid, startAt]);

  // Mantener la hoja visible dentro del rango.
  useEffect(() => {
    if (layout && page > layout.pages.length - 1) setPage(layout.pages.length - 1);
  }, [layout, page]);

  // Al abrir: foco en la búsqueda y precios al día (pueden haber cambiado desde que se guardó la lista).
  useEffect(() => {
    if (!isOpen) return;
    const t = window.setTimeout(() => searchRef.current?.focus(), 80);
    queueRef.current.forEach((item) => {
      getProductsFilters(item.code)
        .then((list) => {
          const fresh = list.find((p) => p.id === item.id);
          const updated = fresh ? toLabelItem(fresh) : null;
          if (!updated) return;
          setQueue((prev) =>
            prev.map((q) => (q.id === item.id ? { ...q, name: updated.name, price: updated.price, code: updated.code } : q)),
          );
        })
        .catch(() => undefined);
    });
    return () => window.clearTimeout(t);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  // Búsqueda con espera corta (no consulta en cada tecla).
  useEffect(() => {
    const text = term.trim();
    if (text.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    const seq = ++searchSeq.current;
    setSearching(true);
    const timer = window.setTimeout(() => {
      getProductsFilters(text)
        .then((list) => {
          if (seq === searchSeq.current) setResults(list.slice(0, 40));
        })
        .catch(() => {
          if (seq === searchSeq.current) setResults([]);
        })
        .finally(() => {
          if (seq === searchSeq.current) setSearching(false);
        });
    }, 280);
    return () => window.clearTimeout(timer);
  }, [term]);

  const addProduct = useCallback((product: Product) => {
    const item = toLabelItem(product);
    if (!item) {
      toast.warn(`"${product.name}" no tiene un código válido para imprimir.`);
      return;
    }
    setQueue((prev) => {
      const exists = prev.some((q) => q.id === item.id);
      return exists ? prev.map((q) => (q.id === item.id ? { ...q, qty: Math.min(999, q.qty + 1) } : q)) : [...prev, item];
    });
  }, []);

  // Enter: sirve para escanear el código de un producto y agregarlo directo.
  const handleSearchEnter = async () => {
    const text = term.trim();
    if (!text) return;
    try {
      const list = await getProductsFilters(text);
      const match = list.find((p) => p.code?.toLowerCase() === text.toLowerCase()) ?? list[0];
      if (!match) {
        toast.info("No se encontró ningún producto.");
        return;
      }
      addProduct(match);
      setTerm("");
      setResults([]);
    } catch {
      toast.error("No se pudo buscar el producto.");
    }
  };

  const setQty = (id: number, qty: number) => {
    const safe = Math.min(999, Math.max(1, Math.floor(qty) || 1));
    setQueue((prev) => prev.map((q) => (q.id === id ? { ...q, qty: safe } : q)));
  };

  const removeItem = (id: number) => setQueue((prev) => prev.filter((q) => q.id !== id));

  const updateSize = (key: "w" | "h", value: number) => {
    setSizes((prev) => ({ ...prev, [style]: { ...prev[style], [key]: value } }));
  };

  const resetSize = () => {
    setSizes((prev) => ({ ...prev, [style]: { w: styleInfo.w, h: styleInfo.h } }));
  };

  const runPdf = (items: LabelItem[], start: number, fileTag: string) => {
    if (!grid) return null;
    const result = buildLabelPdf({
      style,
      w: size.w,
      h: size.h,
      showPrice,
      guides,
      queue: items,
      startAt: start,
    });
    if (!result) return null;
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
    result.doc.save(`etiquetas_${fileTag}_${stamp}.pdf`);
    if (result.invalid > 0) {
      toast.error(`${result.invalid} etiqueta(s) no se pudieron generar (código inválido o etiqueta muy chica).`);
    } else if (result.tight > 0) {
      toast.warn(`${result.tight} etiqueta(s) tienen el código muy apretado. Agranda el ancho para que el lector las lea bien.`);
    }
    return result;
  };

  const handleGenerate = () => {
    if (!layout || queue.length === 0) return;
    const result = runPdf(queue, startAt, style);
    if (result) {
      setPrintedNext(layout.nextStart);
      toast.success("PDF generado. Imprímelo al 100 % (sin ajustar a la página).");
    }
  };

  const handleTest = () => {
    const item = queue[0] ?? SAMPLE_ITEM;
    const result = runPdf([{ ...item, qty: 1 }], startAt, `prueba_${style}`);
    if (result) {
      toast.info("PDF de prueba con 1 etiqueta. Mídela y ajusta el tamaño si hace falta.");
    }
  };

  const confirmPrinted = () => {
    if (printedNext == null) return;
    setStartAt(printedNext);
    setQueue([]);
    setPage(0);
    toast.success(`Lista limpia. La siguiente hoja empieza en la etiqueta ${printedNext}.`);
  };

  const fillWithItem = (id: number) => {
    if (!layout || layout.freeInLast <= 0) return;
    setQueue((prev) => prev.map((q) => (q.id === id ? { ...q, qty: Math.min(999, q.qty + layout.freeInLast) } : q)));
  };

  if (!isOpen) return null;

  const currentPage = layout?.pages[Math.min(page, (layout?.pages.length ?? 1) - 1)] ?? [];
  const usedInPage = currentPage.filter((c) => typeof c === "number").length;
  const opts = { showPrice, guides };
  const queueIds = new Set(queue.map((q) => q.id));
  const hasNoCodeWarning = results.some((p) => !isPrintableCode(p.code));

  return (
    <div className="lbl-overlay" onClick={onClose}>
      <div className="lbl-modal" role="dialog" aria-modal="true" aria-label="Etiquetadora" onClick={(e) => e.stopPropagation()}>
        <header className="lbl-header">
          <div>
            <h2>🏷️ Etiquetadora</h2>
            <p>Elige productos y cuántas etiquetas de cada uno. Se acomodan en hojas carta para no desperdiciar papel.</p>
          </div>
          <button type="button" className="lbl-close" onClick={onClose} aria-label="Cerrar">
            ✕
          </button>
        </header>

        <div className="lbl-body">
          {/* ───────── Columna izquierda: productos y lista ───────── */}
          <section className="lbl-col lbl-col--left">
            <h3>1. Productos</h3>
            <input
              ref={searchRef}
              className="lbl-input"
              placeholder="Buscar por nombre o escanear código…"
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleSearchEnter();
                }
              }}
            />
            <div className="lbl-results">
              {searching && <p className="lbl-muted">Buscando…</p>}
              {!searching && term.trim().length >= 2 && results.length === 0 && (
                <p className="lbl-muted">Sin resultados.</p>
              )}
              {!searching && term.trim().length < 2 && results.length === 0 && (
                <p className="lbl-muted">Escribe al menos 2 letras. Con un lector, escanea y presiona Enter.</p>
              )}
              {results.map((p) => {
                const printable = isPrintableCode(p.code);
                return (
                  <div key={p.id} className={`lbl-result ${printable ? "" : "lbl-result--off"}`}>
                    <div className="lbl-result-info">
                      <strong>{p.name}</strong>
                      <span>{printable ? p.code : "Sin código"}</span>
                    </div>
                    <button
                      type="button"
                      className="lbl-add"
                      disabled={!printable}
                      title={printable ? "Agregar a la lista" : "Este producto no tiene código de barras"}
                      onClick={() => addProduct(p)}
                    >
                      {queueIds.has(p.id) ? "+1" : "+ Agregar"}
                    </button>
                  </div>
                );
              })}
              {hasNoCodeWarning && <p className="lbl-muted">Los productos sin código no se pueden etiquetar.</p>}
            </div>

            <h3>2. Lista a imprimir</h3>
            <div className="lbl-queue">
              {queue.length === 0 && <p className="lbl-muted">Aún no hay productos en la lista.</p>}
              {queue.map((item, index) => (
                <div key={item.id} className="lbl-queue-row">
                  <span className="lbl-dot" style={{ background: TINTS[index % TINTS.length] }} />
                  <div className="lbl-queue-info">
                    <strong title={item.name}>{item.name}</strong>
                    <span>
                      {item.code} · {formatPrice(item.price)}
                    </span>
                  </div>
                  {layout && layout.freeInLast > 0 && (
                    <button
                      type="button"
                      className="lbl-fill"
                      title={`Agregar ${layout.freeInLast} etiquetas más de este producto para llenar la hoja`}
                      onClick={() => fillWithItem(item.id)}
                    >
                      +{layout.freeInLast}
                    </button>
                  )}
                  <div className="lbl-stepper">
                    <button type="button" onClick={() => setQty(item.id, item.qty - 1)} aria-label="Menos">
                      −
                    </button>
                    <input
                      type="number"
                      min={1}
                      max={999}
                      value={item.qty}
                      onChange={(e) => setQty(item.id, Number(e.target.value))}
                      onFocus={(e) => e.target.select()}
                    />
                    <button type="button" onClick={() => setQty(item.id, item.qty + 1)} aria-label="Más">
                      +
                    </button>
                  </div>
                  <button type="button" className="lbl-remove" onClick={() => removeItem(item.id)} aria-label="Quitar">
                    ✕
                  </button>
                </div>
              ))}
            </div>

            <div className="lbl-summary">
              {layout && queue.length > 0 ? (
                <>
                  <strong>
                    {layout.totalLabels} etiquetas · {queue.length} producto{queue.length === 1 ? "" : "s"} ·{" "}
                    {layout.pages.length} hoja{layout.pages.length === 1 ? "" : "s"}
                  </strong>
                  <span>
                    {layout.freeInLast > 0
                      ? `Faltan ${layout.freeInLast} para llenar la última hoja`
                      : "La última hoja queda completa"}
                  </span>
                </>
              ) : (
                <span>Agrega productos para ver cuántas hojas necesitas.</span>
              )}
            </div>

            <div className="lbl-start">
              <label htmlFor="lbl-start-input">
                <strong>3. Hoja ya usada</strong>
                <span>Empezar desde la etiqueta</span>
              </label>
              <input
                id="lbl-start-input"
                type="number"
                min={1}
                max={grid?.perSheet ?? 1}
                value={startAt}
                onChange={(e) => setStartAt(Math.max(1, Math.floor(Number(e.target.value)) || 1))}
                onFocus={(e) => e.target.select()}
              />
              <small>{startAt > 1 ? `${startAt - 1} ya usadas` : "hoja nueva"}</small>
            </div>
          </section>

          {/* ───────── Columna derecha: presentación y vista previa ───────── */}
          <section className="lbl-col lbl-col--right">
            <h3>Presentación</h3>
            <div className="lbl-styles">
              {STYLES.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={`lbl-style ${style === s.id ? "lbl-style--active" : ""}`}
                  onClick={() => setStyle(s.id)}
                >
                  <strong>{s.title}</strong>
                  <span>{s.hint}</span>
                </button>
              ))}
            </div>

            <div className="lbl-options">
              <div className="lbl-size">
                <label>
                  Ancho
                  <input
                    type="number"
                    min={15}
                    max={200}
                    step={1}
                    value={size.w}
                    onChange={(e) => updateSize("w", Number(e.target.value))}
                  />
                  <em>mm</em>
                </label>
                <label>
                  Alto
                  <input
                    type="number"
                    min={8}
                    max={260}
                    step={1}
                    value={size.h}
                    onChange={(e) => updateSize("h", Number(e.target.value))}
                  />
                  <em>mm</em>
                </label>
                <button type="button" className="lbl-link" onClick={resetSize}>
                  Restablecer
                </button>
              </div>
              <label className="lbl-check">
                <input type="checkbox" checked={showPrice} onChange={(e) => setShowPrice(e.target.checked)} />
                Precio
              </label>
              <label className="lbl-check">
                <input type="checkbox" checked={guides} onChange={(e) => setGuides(e.target.checked)} />
                Líneas para recortar
              </label>
            </div>
            <p className="lbl-grid-info">
              {grid
                ? `Caben ${grid.cols} × ${grid.rows} = ${grid.perSheet} por hoja carta${
                    style === "tab" ? ` · tamaño desplegado; doblada mide ${size.w} × ${size.h / 2} mm` : ""
                  }`
                : "Ese tamaño no cabe en una hoja carta."}
            </p>

            <div className="lbl-preview">
              <div className="lbl-preview-bar">
                <strong>
                  {layout
                    ? `Hoja ${Math.min(page, layout.pages.length - 1) + 1} de ${layout.pages.length} · ${usedInPage} de ${grid?.perSheet ?? 0} con etiqueta`
                    : "Vista previa"}
                </strong>
                <div className="lbl-pager">
                  <button type="button" disabled={page <= 0} onClick={() => setPage((p) => Math.max(0, p - 1))} aria-label="Hoja anterior">
                    ‹
                  </button>
                  <button
                    type="button"
                    disabled={!layout || page >= layout.pages.length - 1}
                    onClick={() => setPage((p) => p + 1)}
                    aria-label="Hoja siguiente"
                  >
                    ›
                  </button>
                </div>
              </div>
              <div className="lbl-sheet-wrap">
                {grid ? (
                  <svg
                    className="lbl-sheet"
                    viewBox={`0 0 ${PAPER.w} ${PAPER.h}`}
                    role="img"
                    aria-label="Vista previa de la hoja"
                  >
                    <rect width={PAPER.w} height={PAPER.h} fill="#ffffff" />
                    {currentPage.map((cell, slot) => {
                      const pos = slotPosition(grid, slot);
                      if (cell === "used") {
                        return (
                          <rect
                            key={slot}
                            x={pos.x}
                            y={pos.y}
                            width={grid.w}
                            height={grid.h}
                            fill="#f1f5f9"
                            stroke="#cbd5e1"
                            strokeWidth={0.2}
                          />
                        );
                      }
                      if (cell === null) {
                        return (
                          <rect
                            key={slot}
                            x={pos.x}
                            y={pos.y}
                            width={grid.w}
                            height={grid.h}
                            fill="none"
                            stroke="#cbd5e1"
                            strokeWidth={0.2}
                            strokeDasharray="1.2 1.2"
                          />
                        );
                      }
                      const built = buildLabel(style, grid.w, grid.h, queue[cell], opts);
                      return (
                        <g key={slot} transform={`translate(${pos.x} ${pos.y})`}>
                          <rect width={grid.w} height={grid.h} fill={TINTS[cell % TINTS.length]} />
                          <rect width={grid.w} height={grid.h} fill="#ffffff" opacity={0.55} />
                          <OpsSvg ops={built.ops} />
                          {built.tight && (
                            <rect width={grid.w} height={grid.h} fill="none" stroke="#dc2626" strokeWidth={0.5} />
                          )}
                        </g>
                      );
                    })}
                  </svg>
                ) : (
                  <p className="lbl-muted">Ajusta el ancho y el alto.</p>
                )}
              </div>
              <p className="lbl-legend">
                Cada color es un producto · punteado = libre · gris = ya usada · borde rojo = código muy apretado.
              </p>
            </div>
          </section>
        </div>

        {printedNext != null && (
          <div className="lbl-banner">
            <span>¿Ya imprimiste? Limpia la lista y la próxima hoja empezará en la etiqueta {printedNext}.</span>
            <button type="button" onClick={confirmPrinted}>
              Sí, limpiar y continuar
            </button>
          </div>
        )}

        <footer className="lbl-footer">
          <button type="button" className="lbl-btn lbl-btn--ghost" onClick={() => setQueue([])} disabled={queue.length === 0}>
            Vaciar lista
          </button>
          <button type="button" className="lbl-btn lbl-btn--ghost" onClick={handleTest} disabled={!grid}>
            Imprimir 1 de prueba
          </button>
          <span className="lbl-spacer" />
          <button type="button" className="lbl-btn lbl-btn--primary" onClick={handleGenerate} disabled={!grid || queue.length === 0}>
            Generar PDF
          </button>
        </footer>
      </div>
    </div>
  );
};

export default LabelPrinterModal;
