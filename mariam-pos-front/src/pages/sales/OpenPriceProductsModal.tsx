import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IoClose, IoSearch } from "react-icons/io5";
import { getOpenPriceProducts } from "../../api/products";
import type { Product } from "../../types";
import "../../styles/pages/sales/openPriceProductsModal.css";

interface OpenPriceProductsModalProps {
  onClose: () => void;
  /** Called with the chosen product; the sales screen then asks for its price. */
  onSelectProduct: (product: Product) => void;
}

/** Lowercase + strip accents so "cafe" finds "Café". */
const normalize = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

/**
 * "Productos sin código": every active open-price product as a card, so the
 * cashier can find one quickly (search by name or code, arrow keys + Enter, or
 * tap) instead of typing its name in the main search box.
 */
const OpenPriceProductsModal: React.FC<OpenPriceProductsModalProps> = ({
  onClose,
  onSelectProduct,
}) => {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const gridRef = useRef<HTMLUListElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setProducts(await getOpenPriceProducts());
    } catch (err) {
      console.error("Error cargando productos sin código:", err);
      setError("No se pudieron cargar los productos.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const term = normalize(query.trim());
    if (!term) return products;
    return products.filter(
      (p) => normalize(p.name).includes(term) || normalize(p.code ?? "").includes(term),
    );
  }, [products, query]);

  // Keep the highlighted card inside the visible area while using the keyboard.
  useEffect(() => {
    gridRef.current
      ?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, filtered]);

  // Escape closes the modal.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const handleSelect = (product: Product) => {
    onSelectProduct(product);
    onClose();
  };

  /** Cards per row right now (the grid is responsive), read from the layout. */
  const getColumns = () => {
    const cards = gridRef.current?.querySelectorAll<HTMLElement>("[data-index]");
    if (!cards || cards.length === 0) return 1;
    const firstRowTop = cards[0].offsetTop;
    let columns = 0;
    for (const card of cards) {
      if (card.offsetTop !== firstRowTop) break;
      columns += 1;
    }
    return Math.max(1, columns);
  };

  const move = (delta: number) =>
    setActiveIndex((i) => Math.min(Math.max(i + delta, 0), filtered.length - 1));

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (filtered.length === 0) return;
    const input = e.currentTarget;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      move(getColumns());
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      move(-getColumns());
    } else if (e.key === "ArrowRight" && input.selectionStart === input.value.length) {
      // Only at the end of the text: otherwise the arrow keeps moving the caret.
      e.preventDefault();
      move(1);
    } else if (e.key === "ArrowLeft" && input.selectionEnd === 0) {
      e.preventDefault();
      move(-1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = filtered[Math.min(activeIndex, filtered.length - 1)];
      if (target) handleSelect(target);
    }
  };

  const clearSearch = () => {
    setQuery("");
    setActiveIndex(0);
    inputRef.current?.focus();
  };

  const renderBody = () => {
    if (loading) {
      return (
        <div className="opm-state" role="status">
          <div className="opm-spinner" aria-hidden />
          <p>Cargando productos…</p>
        </div>
      );
    }
    if (error) {
      return (
        <div className="opm-state opm-state--error" role="alert">
          <p>⚠️ {error}</p>
          <button type="button" className="opm-btn" onClick={() => void load()}>
            Reintentar
          </button>
        </div>
      );
    }
    if (products.length === 0) {
      return (
        <div className="opm-state">
          <span className="opm-state-icon" aria-hidden>
            💲
          </span>
          <p className="opm-state-title">Aún no hay productos sin código</p>
          <p className="opm-state-hint">
            Créalos en <strong>Productos</strong> con tipo de venta <strong>«Precio abierto»</strong>.
          </p>
        </div>
      );
    }
    if (filtered.length === 0) {
      return (
        <div className="opm-state">
          <span className="opm-state-icon" aria-hidden>
            🔎
          </span>
          <p className="opm-state-title">Sin resultados para «{query.trim()}»</p>
          <button type="button" className="opm-btn" onClick={clearSearch}>
            Limpiar búsqueda
          </button>
        </div>
      );
    }
    return (
      <ul className="opm-grid" ref={gridRef}>
        {filtered.map((product, index) => (
          <li key={product.id}>
            <button
              type="button"
              data-index={index}
              className={`opm-card${index === activeIndex ? " is-active" : ""}`}
              aria-current={index === activeIndex ? "true" : undefined}
              onClick={() => handleSelect(product)}
              onMouseEnter={() => setActiveIndex(index)}
              title={product.name}
            >
              <span className="opm-card-icon" aria-hidden>
                {product.icon || "💲"}
              </span>
              <span className="opm-card-name">{product.name}</span>
              {product.code && <span className="opm-card-code">{product.code}</span>}
              <span className="opm-card-tag">Ingresar precio</span>
            </button>
          </li>
        ))}
      </ul>
    );
  };

  return (
    <div className="opm-overlay" onClick={onClose} role="presentation">
      <div
        className="opm-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="opm-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="opm-header">
          <div className="opm-header-text">
            <h2 id="opm-title" className="opm-title">
              Productos sin código
            </h2>
            {!loading && !error && products.length > 0 && (
              <span className="opm-subtitle">
                {filtered.length === products.length
                  ? `${products.length} ${products.length === 1 ? "producto" : "productos"}`
                  : `${filtered.length} de ${products.length}`}
              </span>
            )}
          </div>
          <button type="button" className="opm-close" onClick={onClose} aria-label="Cerrar">
            <IoClose size={22} aria-hidden />
          </button>
        </header>

        <div className="opm-search-wrap">
          <div className="opm-search">
            <IoSearch aria-hidden />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveIndex(0);
              }}
              onKeyDown={handleSearchKeyDown}
              placeholder="Buscar por nombre o código"
              aria-label="Buscar producto sin código por nombre o código"
              autoComplete="off"
              autoFocus
            />
            {query && (
              <button
                type="button"
                className="opm-search-clear"
                onClick={clearSearch}
                aria-label="Limpiar búsqueda"
              >
                ✕
              </button>
            )}
          </div>
        </div>

        <div className="opm-content">{renderBody()}</div>

        <footer className="opm-footer">
          <span>← ↑ ↓ → moverse</span>
          <span>Enter elegir</span>
          <span>Esc cerrar</span>
        </footer>
      </div>
    </div>
  );
};

export default OpenPriceProductsModal;
