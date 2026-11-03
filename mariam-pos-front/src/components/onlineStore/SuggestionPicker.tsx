import React, { useEffect, useRef, useState } from 'react';
import { IoClose, IoSearch, IoCheckmark } from 'react-icons/io5';
import { searchOnlineStoreProducts, type SuggestedProduct } from '../../api/onlineStoreOrders';
import { MAX_SUGGESTIONS_PER_ITEM, effectiveSuggestedPrice } from './orderItemUtils';

interface SuggestionPickerProps {
  /** Name of the unavailable product (dialog title). */
  productName: string;
  /** Online store product id of the unavailable item (cannot be suggested). */
  ownProductId: number | null;
  branchId: number | null;
  selected: SuggestedProduct[];
  onChange: (next: SuggestedProduct[]) => void;
  onClose: () => void;
}

const SEARCH_DEBOUNCE_MS = 300;

const formatPrice = (price: number) =>
  new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(price ?? 0);

/**
 * Dialog to pick up to 3 alternatives from the ONLINE STORE catalog
 * (search by name or code) for an unavailable order item.
 */
const SuggestionPicker: React.FC<SuggestionPickerProps> = ({
  productName,
  ownProductId,
  branchId,
  selected,
  onChange,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SuggestedProduct[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef(0);

  // Debounced search; ignores stale responses.
  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) {
      setResults([]);
      setLoading(false);
      setError(null);
      return;
    }
    const requestId = ++requestRef.current;
    setLoading(true);
    const timer = globalThis.setTimeout(() => {
      searchOnlineStoreProducts(term, branchId)
        .then((list) => {
          if (requestId !== requestRef.current) return;
          setResults(list.filter((p) => p.id !== ownProductId));
          setError(null);
        })
        .catch((e: unknown) => {
          if (requestId !== requestRef.current) return;
          setResults([]);
          setError(e instanceof Error ? e.message : 'No se pudo buscar.');
        })
        .finally(() => {
          if (requestId === requestRef.current) setLoading(false);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => globalThis.clearTimeout(timer);
  }, [query, branchId, ownProductId]);

  const isSelected = (id: number) => selected.some((p) => p.id === id);
  const isFull = selected.length >= MAX_SUGGESTIONS_PER_ITEM;

  const toggle = (product: SuggestedProduct) => {
    if (isSelected(product.id)) {
      onChange(selected.filter((p) => p.id !== product.id));
    } else if (!isFull) {
      onChange([...selected, product]);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
    }
  };

  return (
    <div
      className="rvw-layer"
      role="presentation"
      onClick={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={handleKeyDown}
    >
      <div className="rvw-dialog rvw-dialog--picker" role="dialog" aria-modal="true" aria-labelledby="rvw-picker-title">
        <div className="rvw-dialog-header">
          <div>
            <h3 id="rvw-picker-title">Sugerir alternativa</h3>
            <p className="rvw-picker-sub">
              En lugar de <strong>{productName}</strong>
            </p>
          </div>
          <button type="button" className="rvw-close" onClick={onClose} aria-label="Cerrar">
            <IoClose aria-hidden />
          </button>
        </div>

        <div className="rvw-picker-body">
          <div className="rvw-picker-search">
            <IoSearch aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar en la tienda en línea por nombre o código"
              aria-label="Buscar producto por nombre o código"
              autoFocus
            />
          </div>

          <p className="rvw-picker-count" aria-live="polite">
            {selected.length} de {MAX_SUGGESTIONS_PER_ITEM} seleccionados
            {isFull && ' · máximo alcanzado'}
          </p>

          <div className="rvw-picker-results">
            {query.trim().length < 2 ? (
              <p className="rvw-picker-empty">Escribe al menos 2 letras o un código.</p>
            ) : loading ? (
              <div className="rvw-state">
                <div className="rvw-spinner" aria-hidden />
              </div>
            ) : error ? (
              <p className="rvw-picker-empty rvw-picker-empty--error">{error}</p>
            ) : results.length === 0 ? (
              <p className="rvw-picker-empty">Sin resultados en la tienda en línea.</p>
            ) : (
              <ul className="rvw-picker-list">
                {results.map((p) => {
                  const chosen = isSelected(p.id);
                  const price = effectiveSuggestedPrice(p);
                  return (
                    <li key={p.id}>
                      <button
                        type="button"
                        className={`rvw-picker-item${chosen ? ' is-selected' : ''}`}
                        onClick={() => toggle(p)}
                        disabled={!chosen && isFull}
                        aria-pressed={chosen}
                      >
                        <span className="rvw-picker-thumb" aria-hidden>
                          {p.imageUrl ? <img src={p.imageUrl} alt="" /> : '🛒'}
                        </span>
                        <span className="rvw-picker-info">
                          <span className="rvw-picker-name">{p.name}</span>
                          {p.code && <span className="rvw-picker-code">{p.code}</span>}
                        </span>
                        <span className="rvw-picker-price">{formatPrice(price)}</span>
                        <span className="rvw-picker-mark" aria-hidden>
                          {chosen && <IoCheckmark />}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        <div className="rvw-picker-footer">
          <button type="button" className="rvw-btn rvw-btn--primary" onClick={onClose}>
            Listo
          </button>
        </div>
      </div>
    </div>
  );
};

export default SuggestionPicker;
