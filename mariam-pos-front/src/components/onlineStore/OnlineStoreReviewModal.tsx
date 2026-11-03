import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { IoClose, IoCheckmark, IoRemove, IoAdd } from 'react-icons/io5';
import '../../styles/components/onlineStoreReviewModal.css';
import {
  fetchOnlineStoreOrderById,
  reviewOnlineStoreOrderAvailability,
  fetchOnlineStoreProductById,
  type StoreOrder,
  type StoreOrderItem,
  type StoreProductPreview,
  type SuggestedProduct,
} from '../../api/onlineStoreOrders';
import SuggestionPicker from './SuggestionPicker';
import { ORDER_STATUS } from '../../constants/onlineStoreOrderStatus';
import {
  toDateTimeLocalValue,
  dateTimeLocalToIso,
  formatEstimatedAvailableAt,
  isOnlineOnlyOrder,
  MAX_SUGGESTIONS_PER_ITEM,
} from './orderItemUtils';

export interface OnlineStoreReviewModalProps {
  open: boolean;
  orderId: number | null;
  onClose: () => void;
  onSuccess: (message?: string | null, errorMessage?: string | null) => void;
}

const formatPrice = (price: number) =>
  new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(price ?? 0);

const formatDateTime = (iso?: string) => {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('es-MX', {
      timeZone: 'America/Mexico_City',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
};

/**
 * Per-unit amount derived from the item subtotal, so presentations (packs)
 * priced differently from `unitPrice` are estimated correctly.
 */
const unitAmount = (item: StoreOrderItem): number =>
  item.quantity > 0 ? (Number(item.subtotal) || 0) / item.quantity : Number(item.unitPrice) || 0;

const OnlineStoreReviewModal: React.FC<OnlineStoreReviewModalProps> = ({
  open,
  orderId,
  onClose,
  onSuccess,
}) => {
  const [order, setOrder] = useState<StoreOrder | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDialogOpen, setConfirmDialogOpen] = useState(false);
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [productModalProduct, setProductModalProduct] = useState<StoreProductPreview | null>(null);
  const [productModalLoading, setProductModalLoading] = useState(false);
  const [scannedBarcode, setScannedBarcode] = useState('');
  const [itemAvailability, setItemAvailability] = useState<Record<number, boolean | null>>({});
  const [confirmedQuantity, setConfirmedQuantity] = useState<Record<number, number>>({});
  // Alternatives (online store products) per unavailable item, and the item
  // whose suggestion picker is open (null = closed).
  const [suggestions, setSuggestions] = useState<Record<number, SuggestedProduct[]>>({});
  const [pickerItemId, setPickerItemId] = useState<number | null>(null);
  // "Sobre pedido" (optional): estimated date-time for the whole order.
  const [isBackorder, setIsBackorder] = useState(false);
  const [estimatedLocal, setEstimatedLocal] = useState('');

  const removeSuggestion = (itemId: number, productId: number) => {
    setSuggestions((prev) => ({
      ...prev,
      [itemId]: (prev[itemId] ?? []).filter((p) => p.id !== productId),
    }));
  };

  /** Turning it on suggests tomorrow 10:00 (editable). */
  const toggleBackorder = (enabled: boolean) => {
    setIsBackorder(enabled);
    if (enabled && !estimatedLocal) {
      const suggested = new Date();
      suggested.setDate(suggested.getDate() + 1);
      suggested.setHours(10, 0, 0, 0);
      setEstimatedLocal(toDateTimeLocalValue(suggested));
    }
  };

  const loadOrder = useCallback(async () => {
    if (!orderId || !open) return;
    setLoading(true);
    try {
      const data = await fetchOnlineStoreOrderById(orderId);
      setOrder(data);
      const avail: Record<number, boolean | null> = {};
      const qty: Record<number, number> = {};
      const sugg: Record<number, SuggestedProduct[]> = {};
      (data.items || []).forEach((item: StoreOrderItem) => {
        avail[item.id] = item.isAvailable ?? null;
        qty[item.id] = item.confirmedQuantity ?? item.quantity;
        sugg[item.id] = item.suggestedProducts ?? [];
      });
      setItemAvailability(avail);
      setConfirmedQuantity(qty);
      setSuggestions(sugg);
    } catch {
      setOrder(null);
    } finally {
      setLoading(false);
    }
  }, [orderId, open]);

  useEffect(() => {
    if (open && orderId) void loadOrder();
    if (!open) {
      setOrder(null);
      setItemAvailability({});
      setConfirmedQuantity({});
      setProductModalOpen(false);
      setProductModalProduct(null);
      setScannedBarcode('');
      setConfirmDialogOpen(false);
      setIsBackorder(false);
      setEstimatedLocal('');
      setSuggestions({});
      setPickerItemId(null);
    }
  }, [open, orderId, loadOrder]);

  const closeProductModal = useCallback(() => {
    setProductModalOpen(false);
    setProductModalProduct(null);
    setScannedBarcode('');
  }, []);

  // Escape closes the top-most layer only (product detail > confirm > modal).
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      if (pickerItemId != null) setPickerItemId(null);
      else if (productModalOpen) closeProductModal();
      else if (confirmDialogOpen) {
        if (!saving) setConfirmDialogOpen(false);
      } else if (!saving) onClose?.();
    };
    // Capture phase so the parent modal's Escape handler does not also fire.
    globalThis.addEventListener?.('keydown', onKeyDown, true);
    return () => globalThis.removeEventListener?.('keydown', onKeyDown, true);
  }, [open, pickerItemId, productModalOpen, confirmDialogOpen, saving, onClose, closeProductModal]);

  const items = useMemo(() => order?.items ?? [], [order]);

  /** Clicking the active option again resets the item to pending. */
  const toggleAvailability = (itemId: number, value: boolean) => {
    setItemAvailability((prev) => ({ ...prev, [itemId]: prev[itemId] === value ? null : value }));
  };

  const setQuantity = (itemId: number, value: number, max: number) => {
    const num = Math.min(max, Math.max(0, Number.isFinite(value) ? Math.trunc(value) : 0));
    setConfirmedQuantity((prev) => ({ ...prev, [itemId]: num }));
  };

  const stats = useMemo(() => {
    let available = 0;
    let partial = 0;
    let unavailable = 0;
    let pending = 0;
    let estimatedTotal = 0;
    for (const item of items) {
      const state = itemAvailability[item.id] ?? null;
      if (state === true) {
        available += 1;
        const qty = confirmedQuantity[item.id] ?? item.quantity;
        if (qty < item.quantity) partial += 1;
        estimatedTotal += unitAmount(item) * qty;
      } else if (state === false) {
        unavailable += 1;
      } else {
        pending += 1;
      }
    }
    const reviewed = available + unavailable;
    return { available, partial, unavailable, pending, reviewed, estimatedTotal };
  }, [items, itemAvailability, confirmedQuantity]);

  // "Sobre pedido": optional estimated date-time for the whole order.
  // Only offered for "Solo tienda online" orders (same rule as the list badge).
  // When enabled, a valid future date is required to confirm.
  const canSetEstimatedDate = isOnlineOnlyOrder(order);
  const estimatedIso = canSetEstimatedDate && isBackorder ? dateTimeLocalToIso(estimatedLocal) : null;
  const estimatedIsPast = estimatedIso !== null && new Date(estimatedIso).getTime() < Date.now();
  const backorderInvalid =
    canSetEstimatedDate && isBackorder && (estimatedIso === null || estimatedIsPast);
  const estimatedLabel = formatEstimatedAvailableAt(estimatedIso);

  const canConfirm = items.length > 0 && stats.pending === 0 && !backorderInvalid;

  // Suggestion picker target and total suggestions that will be sent
  // (only items still marked "No disponible" count).
  const pickerItem = pickerItemId != null ? items.find((i) => i.id === pickerItemId) ?? null : null;
  const suggestionsCount = items.reduce(
    (sum, item) => sum + (itemAvailability[item.id] === false ? suggestions[item.id]?.length ?? 0 : 0),
    0,
  );

  const handleConfirmClick = () => {
    if (!canConfirm || saving) return;
    setConfirmDialogOpen(true);
  };

  const handleProductNameClick = useCallback(async (item: StoreOrderItem) => {
    const productId = item.productId;
    if (!productId) return;
    setProductModalOpen(true);
    setProductModalProduct(null);
    setProductModalLoading(true);
    try {
      const data = await fetchOnlineStoreProductById(productId);
      setProductModalProduct(data);
    } catch {
      setProductModalProduct(null);
    } finally {
      setProductModalLoading(false);
    }
  }, []);

  const productCode = productModalProduct?.code?.trim() ?? '';
  const scannedTrimmed = scannedBarcode.trim();
  const barcodeMatch = scannedTrimmed !== '' && productCode !== '' && scannedTrimmed === productCode;
  const barcodeMismatch =
    scannedTrimmed !== '' && productCode !== '' && scannedTrimmed !== productCode;

  const handleConfirmAvailability = async () => {
    setConfirmDialogOpen(false);
    if (!order || order.status !== ORDER_STATUS.UNDER_REVIEW) return;
    const payload = (order.items || []).map((item) => {
      const available = itemAvailability[item.id] === true;
      const qty = available
        ? (confirmedQuantity[item.id] != null ? confirmedQuantity[item.id] : item.quantity)
        : 0;
      return {
        itemId: item.id,
        isAvailable: available,
        confirmedQuantity: Math.min(Math.max(0, qty), item.quantity),
        // Alternatives only for unavailable items; key omitted when none
        // (same request body as before for orders without suggestions).
        ...(!available && (suggestions[item.id]?.length ?? 0) > 0
          ? { suggestedProductIds: suggestions[item.id].map((p) => p.id) }
          : {}),
      };
    });
    setSaving(true);
    try {
      await reviewOnlineStoreOrderAvailability(order.id, payload, {
        estimatedAvailableAt: estimatedIso,
      });
      onSuccess?.('Disponibilidad confirmada. El cliente ha sido notificado.');
      onClose?.();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo confirmar.';
      onSuccess?.(null, msg);
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  const clientName = order?.user?.name || order?.user?.email || '—';
  const clientEmail = order?.user?.name && order?.user?.email ? order.user.email : '';
  const deliveryName = order?.deliveryType?.name || '—';
  const isDelivery = order?.deliveryType?.code === 'delivery';
  const orderTotal = Number(order?.total) || 0;

  const renderState = (message: string) => (
    <div className="rvw-state">
      <p>{message}</p>
      <button type="button" className="rvw-btn rvw-btn--secondary" onClick={onClose}>
        Cerrar
      </button>
    </div>
  );

  const renderItemRow = (item: StoreOrderItem) => {
    const index = items.indexOf(item) + 1;
    const state = itemAvailability[item.id] ?? null;
    const qty = confirmedQuantity[item.id] ?? item.quantity;
    const isPartial = state === true && qty < item.quantity;
    const meta = [item.presentationName?.trim(), item.code?.trim()].filter(Boolean).join(' · ');
    const rowClass = [
      'rvw-item',
      state === true ? 'rvw-item--available' : '',
      state === false ? 'rvw-item--unavailable' : '',
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <li key={item.id} className={rowClass}>
        <span className="rvw-item-index" aria-hidden>
          {index}
        </span>

        <div className="rvw-item-main">
          {item.productId ? (
            <button
              type="button"
              className="rvw-item-name rvw-item-name--link"
              onClick={() => void handleProductNameClick(item)}
              title={`${item.productName} — ver producto y validar código`}
            >
              {item.productName}
            </button>
          ) : (
            <span className="rvw-item-name" title={item.productName}>
              {item.productName}
            </span>
          )}
          <span className="rvw-item-meta">
            {item.quantity} × {formatPrice(item.unitPrice)}
            {meta && <span className="rvw-item-meta-extra"> · {meta}</span>}
          </span>

          {/* Alternatives: only for items marked "No disponible" */}
          {state === false && (
            <div className="rvw-sugg">
              {(suggestions[item.id] ?? []).map((p) => (
                <span key={p.id} className="rvw-sugg-chip" title={p.name}>
                  <span className="rvw-sugg-chip-name">{p.name}</span>
                  <button
                    type="button"
                    className="rvw-sugg-chip-remove"
                    onClick={() => removeSuggestion(item.id, p.id)}
                    aria-label={`Quitar sugerencia ${p.name}`}
                    disabled={saving}
                  >
                    <IoClose aria-hidden />
                  </button>
                </span>
              ))}
              {(suggestions[item.id]?.length ?? 0) < MAX_SUGGESTIONS_PER_ITEM && (
                <button
                  type="button"
                  className="rvw-eta-edit-link rvw-sugg-add"
                  onClick={() => setPickerItemId(item.id)}
                  disabled={saving}
                >
                  ＋ Sugerir alternativa
                </button>
              )}
            </div>
          )}
        </div>

        <span className="rvw-item-subtotal">
          {isPartial ? (
            <>
              <span className="rvw-item-subtotal-old">{formatPrice(item.subtotal)}</span>
              {formatPrice(unitAmount(item) * qty)}
            </>
          ) : (
            formatPrice(item.subtotal)
          )}
        </span>

        <div className="rvw-item-actions">
          <div className="rvw-seg" role="group" aria-label={`Disponibilidad de ${item.productName}`}>
            <button
              type="button"
              className={`rvw-seg-btn rvw-seg-btn--yes${state === true ? ' is-active' : ''}`}
              aria-pressed={state === true}
              onClick={() => toggleAvailability(item.id, true)}
              disabled={saving}
            >
              <IoCheckmark aria-hidden />
              Disponible
            </button>
            <button
              type="button"
              className={`rvw-seg-btn rvw-seg-btn--no${state === false ? ' is-active' : ''}`}
              aria-pressed={state === false}
              onClick={() => toggleAvailability(item.id, false)}
              disabled={saving}
            >
              <IoClose aria-hidden />
              No
            </button>
          </div>

          <div className={`rvw-qty${state === true ? '' : ' rvw-qty--hidden'}`}>
            <button
              type="button"
              className="rvw-qty-btn"
              onClick={() => setQuantity(item.id, qty - 1, item.quantity)}
              disabled={saving || state !== true || qty <= 0}
              aria-label={`Restar 1 a ${item.productName}`}
              tabIndex={state === true ? 0 : -1}
            >
              <IoRemove aria-hidden />
            </button>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={item.quantity}
              value={qty}
              onChange={(e) => setQuantity(item.id, Number(e.target.value), item.quantity)}
              className="rvw-qty-input"
              aria-label={`Cantidad disponible de ${item.productName}, de ${item.quantity}`}
              disabled={saving || state !== true}
              tabIndex={state === true ? 0 : -1}
            />
            <span className="rvw-qty-of">/ {item.quantity}</span>
            <button
              type="button"
              className="rvw-qty-btn"
              onClick={() => setQuantity(item.id, qty + 1, item.quantity)}
              disabled={saving || state !== true || qty >= item.quantity}
              aria-label={`Sumar 1 a ${item.productName}`}
              tabIndex={state === true ? 0 : -1}
            >
              <IoAdd aria-hidden />
            </button>
          </div>
        </div>
      </li>
    );
  };

  const renderContent = () => {
    if (loading) {
      return (
        <div className="rvw-state">
          <div className="rvw-spinner" aria-hidden />
          <p>Cargando pedido…</p>
        </div>
      );
    }
    if (!order) return renderState('No se pudo cargar el pedido.');
    if (order.status !== ORDER_STATUS.UNDER_REVIEW) {
      return renderState('Este pedido ya no está en revisión.');
    }

    return (
      <>
        <div className="rvw-body">
          {isDelivery && order.deliveryAddress && (
            <div className="rvw-context">
              <span aria-hidden>🚚</span>
              <span>
                <strong>Envío a:</strong> {order.deliveryAddress}
              </span>
            </div>
          )}

          {/* Products */}
          <section className="rvw-products" aria-label="Productos del pedido">
            <div className="rvw-list-wrap">
              <ul className="rvw-list">{items.map(renderItemRow)}</ul>
            </div>
          </section>

          {/* Optional estimated delivery date for the whole order ("sobre pedido"),
              right below the products table. Only for "Solo tienda online" orders. */}
          {canSetEstimatedDate && (
          <div className="rvw-eta-edit">
            {isBackorder ? (
              <>
                <label htmlFor="rvw-backorder-date" className="rvw-eta-edit-label">
                  <span aria-hidden>📅</span> Fecha estimada de entrega
                </label>
                <input
                  id="rvw-backorder-date"
                  type="datetime-local"
                  className="rvw-eta-edit-input"
                  value={estimatedLocal}
                  min={toDateTimeLocalValue(new Date())}
                  onChange={(e) => setEstimatedLocal(e.target.value)}
                  disabled={saving}
                  aria-invalid={backorderInvalid}
                  aria-describedby={backorderInvalid ? 'rvw-backorder-error' : undefined}
                />
                <button
                  type="button"
                  className="rvw-eta-edit-link rvw-eta-edit-link--muted"
                  onClick={() => toggleBackorder(false)}
                  disabled={saving}
                >
                  Quitar
                </button>
                {backorderInvalid && (
                  <span id="rvw-backorder-error" className="rvw-eta-edit-error" role="alert">
                    {estimatedIsPast ? 'La fecha no puede ser en el pasado.' : 'Elige la fecha y hora.'}
                  </span>
                )}
              </>
            ) : (
              <button
                type="button"
                className="rvw-eta-edit-link"
                onClick={() => toggleBackorder(true)}
                disabled={saving}
              >
                <span aria-hidden>📅</span> Agregar fecha estimada de entrega
              </button>
            )}
          </div>
          )}
        </div>

        <footer className="rvw-footer">
          {/* Client */}
          <div className="rvw-foot-block rvw-foot-client">
            <span className="rvw-foot-label">Cliente</span>
            <span className="rvw-foot-strong" title={clientEmail || clientName}>
              {clientName}
            </span>
            <span className="rvw-chip">
              <span aria-hidden>{isDelivery ? '🚚' : '📍'}</span>
              {deliveryName}
            </span>
          </div>

          {/* Summary counters */}
          <div className="rvw-foot-block rvw-foot-stats" aria-label="Resumen de disponibilidad">
            <span className="rvw-foot-stat">
              <span className="rvw-dot rvw-dot--yes" aria-hidden />
              <strong>{stats.available}</strong> Disponibles
            </span>
            {stats.partial > 0 && (
              <span className="rvw-foot-stat">
                <span className="rvw-dot rvw-dot--partial" aria-hidden />
                <strong>{stats.partial}</strong> Parciales
              </span>
            )}
            <span className="rvw-foot-stat">
              <span className="rvw-dot rvw-dot--no" aria-hidden />
              <strong>{stats.unavailable}</strong> No disp.
            </span>
            <span className={`rvw-foot-stat${stats.pending > 0 ? ' rvw-foot-stat--warn' : ''}`}>
              <span className="rvw-dot rvw-dot--pending" aria-hidden />
              <strong>{stats.pending}</strong> Pendientes
            </span>
          </div>

          {/* Totals */}
          <div className="rvw-foot-block rvw-foot-totals">
            <span className="rvw-foot-total">
              <span className="rvw-foot-label">Total del pedido</span>
              <span className="rvw-foot-total-value">{formatPrice(orderTotal)}</span>
            </span>
            <span className="rvw-foot-total rvw-foot-total--main" title="Según los productos marcados como disponibles">
              <span className="rvw-foot-label">Total estimado</span>
              <span className="rvw-foot-total-value">{formatPrice(stats.estimatedTotal)}</span>
            </span>
          </div>

          <div className="rvw-footer-actions">
            <button type="button" className="rvw-btn rvw-btn--secondary" onClick={onClose} disabled={saving}>
              Cancelar
            </button>
            <button
              type="button"
              className="rvw-btn rvw-btn--primary"
              onClick={handleConfirmClick}
              disabled={saving || !canConfirm}
            >
              {saving ? 'Confirmando…' : 'Confirmar disponibilidad'}
            </button>
          </div>
        </footer>
      </>
    );
  };

  return (
    <div
      className="rvw-overlay"
      role="presentation"
      onClick={(e) => e.target === e.currentTarget && !saving && onClose?.()}
    >
      <div className="rvw-modal" role="dialog" aria-modal="true" aria-labelledby="rvw-title">
        <header className="rvw-header">
          <div className="rvw-header-main">
            <h2 id="rvw-title" className="rvw-title">
              Revisar disponibilidad
              {order && <span className="rvw-title-folio">Pedido #{order.id}</span>}
            </h2>
            {order && (
              <p className="rvw-subtitle">
                {clientName}
                {order.createdAt && <> · {formatDateTime(order.createdAt)}</>}
                {' · '}
                {items.length} {items.length === 1 ? 'producto' : 'productos'}
              </p>
            )}
          </div>

          <button type="button" className="rvw-close" onClick={onClose} aria-label="Cerrar" disabled={saving}>
            <IoClose aria-hidden />
          </button>
        </header>

        {renderContent()}
      </div>

      {pickerItem && (
        <SuggestionPicker
          productName={pickerItem.productName}
          ownProductId={pickerItem.productId}
          branchId={order?.branch?.id ?? null}
          selected={suggestions[pickerItem.id] ?? []}
          onChange={(next) => setSuggestions((prev) => ({ ...prev, [pickerItem.id]: next }))}
          onClose={() => setPickerItemId(null)}
        />
      )}

      {productModalOpen && (
        <div
          className="rvw-layer"
          role="presentation"
          onClick={(e) => e.target === e.currentTarget && closeProductModal()}
        >
          <div className="rvw-dialog rvw-dialog--product" role="dialog" aria-modal="true" aria-labelledby="rvw-product-title">
            <div className="rvw-dialog-header">
              <h3 id="rvw-product-title">Detalle del producto</h3>
              <button type="button" className="rvw-close" onClick={closeProductModal} aria-label="Cerrar">
                <IoClose aria-hidden />
              </button>
            </div>
            {productModalLoading ? (
              <div className="rvw-state">
                <div className="rvw-spinner" aria-hidden />
                <p>Cargando…</p>
              </div>
            ) : productModalProduct ? (
              <div className="rvw-product">
                <div className="rvw-product-image">
                  {productModalProduct.images && productModalProduct.images.length > 0 ? (
                    <img src={productModalProduct.images[0].url} alt={productModalProduct.name} />
                  ) : productModalProduct.icon ? (
                    <img src={productModalProduct.icon} alt={productModalProduct.name} />
                  ) : (
                    <span className="rvw-product-noimg">Sin imagen</span>
                  )}
                </div>
                <p className="rvw-product-name">{productModalProduct.name}</p>
                <div className="rvw-product-code">
                  <span>Código</span>
                  <strong>{productModalProduct.code?.trim() || '—'}</strong>
                </div>
                <div className="rvw-field">
                  <label htmlFor="rvw-scan-input">Escanear o ingresar código</label>
                  <input
                    id="rvw-scan-input"
                    type="text"
                    placeholder="Pase el lector o escriba el código"
                    value={scannedBarcode}
                    onChange={(e) => setScannedBarcode(e.target.value)}
                    autoComplete="off"
                    autoFocus
                    aria-describedby="rvw-scan-result"
                  />
                </div>
                <div id="rvw-scan-result" aria-live="polite">
                  {barcodeMatch && <p className="rvw-scan rvw-scan--ok">✓ Código correcto</p>}
                  {barcodeMismatch && <p className="rvw-scan rvw-scan--fail">✕ No coincide con el producto</p>}
                </div>
              </div>
            ) : (
              <div className="rvw-state">
                <p>No se pudo cargar el producto.</p>
              </div>
            )}
          </div>
        </div>
      )}

      {confirmDialogOpen && (
        <div className="rvw-layer" role="presentation">
          <div className="rvw-dialog" role="alertdialog" aria-modal="true" aria-labelledby="rvw-confirm-title">
            <h3 id="rvw-confirm-title" className="rvw-confirm-title">
              ¿Confirmar disponibilidad?
            </h3>
            <p className="rvw-confirm-text">Se notificará al cliente con la siguiente disponibilidad:</p>
            <ul className="rvw-confirm-list">
              <li>
                <span className="rvw-dot rvw-dot--yes" aria-hidden />
                {stats.available} disponibles
                {stats.partial > 0 && ` (${stats.partial} parciales)`}
              </li>
              <li>
                <span className="rvw-dot rvw-dot--no" aria-hidden />
                {stats.unavailable} no disponibles
              </li>
              {suggestionsCount > 0 && (
                <li>
                  <span className="rvw-dot rvw-dot--sugg" aria-hidden />
                  {suggestionsCount} {suggestionsCount === 1 ? 'alternativa sugerida' : 'alternativas sugeridas'} al
                  cliente
                </li>
              )}
            </ul>
            <div className="rvw-confirm-total">
              <span>Total estimado</span>
              <strong>{formatPrice(stats.estimatedTotal)}</strong>
            </div>
            {estimatedLabel && (
              <div className="rvw-eta rvw-eta--block">
                <span aria-hidden>📅</span>
                <span>
                  Fecha estimada de entrega: <strong>{estimatedLabel}</strong>
                </span>
              </div>
            )}
            <div className="rvw-confirm-actions">
              <button
                type="button"
                className="rvw-btn rvw-btn--secondary"
                onClick={() => setConfirmDialogOpen(false)}
                disabled={saving}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="rvw-btn rvw-btn--primary"
                onClick={() => void handleConfirmAvailability()}
                disabled={saving}
                autoFocus
              >
                {saving ? 'Confirmando…' : 'Sí, confirmar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default OnlineStoreReviewModal;
