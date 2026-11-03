import React, { useState, useEffect, useCallback } from 'react';
import { IoClose, IoCheckmark } from 'react-icons/io5';
import { fetchOnlineStoreOrderById, markOnlineStoreOrderReady, type StoreOrder, type StoreOrderItem } from '../../api/onlineStoreOrders';
import { ORDER_STATUS } from '../../constants/onlineStoreOrderStatus';
import PresentationBadge from './OrderItemPresentation';
import { formatItemQuantity, formatEstimatedAvailableAt } from './orderItemUtils';
// Shared `rvw-` base styles (same look as "Revisar disponibilidad").
import '../../styles/components/onlineStoreReviewModal.css';

export interface OnlineStorePreparationModalProps {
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

const OnlineStorePreparationModal: React.FC<OnlineStorePreparationModalProps> = ({
  open,
  orderId,
  onClose,
  onSuccess,
}) => {
  const [order, setOrder] = useState<StoreOrder | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [preparedItems, setPreparedItems] = useState<Record<string | number, boolean>>({});

  const loadOrder = useCallback(async () => {
    if (!orderId || !open) return;
    setLoading(true);
    try {
      const data = await fetchOnlineStoreOrderById(orderId);
      setOrder(data);
      const initial: Record<string | number, boolean> = {};
      (data.items || []).forEach((item: StoreOrderItem, index: number) => {
        const key = item.id ?? `item-${index}`;
        // Only available items need to be checked (unavailable ones have no checkbox)
        initial[key] = false;
      });
      setPreparedItems(initial);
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
      setPreparedItems({});
      setConfirmOpen(false);
    }
  }, [open, orderId, loadOrder]);

  const togglePrepared = (itemId: string | number) => {
    setPreparedItems((prev) => ({ ...prev, [itemId]: !prev[itemId] }));
  };

  const getItemKey = (item: StoreOrderItem, index: number) => item.id ?? `item-${index}`;
  const items = order?.items || [];
  const allPrepared =
    items.length > 0 && items.every((item, index) => item.isAvailable === false || preparedItems[getItemKey(item, index)]);
  const preparedCount = items.filter((item, index) => preparedItems[getItemKey(item, index)]).length;
  const deliveryCode = order?.deliveryType?.code;
  const isDelivery = deliveryCode === 'delivery';
  let readyButtonLabel = 'Marcar como listo para recoger';
  let readyConfirmMessage = '¿Marcar este pedido como listo para recoger? Se notificará al cliente.';
  if (isDelivery) {
    readyButtonLabel = 'Marcar como en camino';
    readyConfirmMessage = '¿Marcar este pedido como en camino? Se notificará al cliente.';
  }

  const handleMarkReadyClick = () => {
    if (!allPrepared || submitting) return;
    setConfirmOpen(true);
  };

  const handleConfirmMarkReady = async () => {
    setConfirmOpen(false);
    if (!order || order.status !== ORDER_STATUS.IN_PREPARATION) return;
    setSubmitting(true);
    try {
      await markOnlineStoreOrderReady(order.id);
      const msg = isDelivery
        ? 'Pedido marcado como en camino. El cliente ha sido notificado.'
        : 'Pedido marcado como listo. El cliente ha sido notificado.';
      onSuccess?.(msg);
      onClose?.();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo actualizar.';
      onSuccess?.(null, msg);
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  const deliveryLabel = order?.deliveryType?.name || 'Entrega';
  const deliveryIcon = isDelivery ? '🚚' : '📍';
  const deliveryText = isDelivery
    ? 'Marca cada producto al embolsarlo para envío.'
    : 'Marca cada producto al embolsarlo para entrega.';

  // Display-only summary values (same per-line formula as before).
  const lineTotal = (item: StoreOrderItem) => (item.confirmedQuantity ?? item.quantity) * item.unitPrice;
  const availableCount = items.filter((item) => item.isAvailable !== false).length;
  const unavailableCount = items.length - availableCount;
  const pendingCount = Math.max(0, availableCount - preparedCount);
  const totalToDeliver = items
    .filter((item) => item.isAvailable !== false)
    .reduce((sum, item) => sum + lineTotal(item), 0);
  const clientName = order?.user?.name || order?.user?.email || '—';
  const estimatedLabel = formatEstimatedAvailableAt(order?.estimatedAvailableAt);

  const handleOverlayKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') onClose?.();
  };

  const renderState = (message: string) => (
    <div className="rvw-state">
      <p>{message}</p>
      <button type="button" className="rvw-btn rvw-btn--secondary" onClick={onClose}>
        Cerrar
      </button>
    </div>
  );

  const renderItem = (item: StoreOrderItem, index: number) => {
    const key = getItemKey(item, index);
    const isUnavailable = item.isAvailable === false;
    const isChecked = Boolean(preparedItems[key]);
    const isPartial =
      !isUnavailable && item.confirmedQuantity != null && item.confirmedQuantity !== item.quantity;
    const name = item.productName ?? 'Producto';
    const rowClass = [
      'rvw-item',
      'rvw-item--check',
      isChecked ? 'rvw-item--available' : '',
      isUnavailable ? 'rvw-item--unavailable' : '',
    ]
      .filter(Boolean)
      .join(' ');

    const content = (
      <>
        {isUnavailable ? (
          <span className="rvw-check rvw-check--disabled" aria-hidden>
            <IoClose />
          </span>
        ) : (
          <>
            <input
              type="checkbox"
              checked={isChecked}
              onChange={() => togglePrepared(key)}
              className="rvw-check-input"
              aria-label={`Preparado: ${name}`}
            />
            <span className="rvw-check" aria-hidden>
              <IoCheckmark />
            </span>
          </>
        )}

        <div className="rvw-item-main">
          <span className="rvw-item-name-row">
            <span className="rvw-item-name" title={name}>
              {name}
            </span>
            <PresentationBadge item={item} />
          </span>
          <span className="rvw-item-meta">
            {isPartial ? (
              <>
                Entregar{' '}
                <strong className="rvw-item-meta-warn">
                  {formatItemQuantity(item, item.confirmedQuantity ?? item.quantity)}
                </strong>{' '}
                de {item.quantity}
              </>
            ) : (
              <>{formatItemQuantity(item, item.quantity)}</>
            )}{' '}
            × {formatPrice(item.unitPrice)}
          </span>
        </div>

        {isUnavailable ? (
          <span className="rvw-badge rvw-badge--no">No disponible</span>
        ) : (
          <span className="rvw-item-subtotal">{formatPrice(lineTotal(item))}</span>
        )}
      </>
    );

    return (
      <li key={String(key)}>
        {isUnavailable ? (
          <div className={rowClass}>{content}</div>
        ) : (
          <label className={rowClass}>{content}</label>
        )}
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
    if (order.status !== ORDER_STATUS.IN_PREPARATION) {
      return renderState('Este pedido ya no está en preparación.');
    }

    return (
      <>
        <div className="rvw-body">
          <div className="rvw-context">
            <span aria-hidden>{deliveryIcon}</span>
            <span>
              <strong>{deliveryLabel}:</strong> {deliveryText}
            </span>
          </div>

          {estimatedLabel && (
            <div className="rvw-eta">
              <span aria-hidden>📅</span>
              <span>
                Sobre pedido · disponible a partir del <strong>{estimatedLabel}</strong>
              </span>
            </div>
          )}

          <section className="rvw-products" aria-label="Productos a preparar">
            <div className="rvw-list-wrap">
              <ul className="rvw-list">{items.map(renderItem)}</ul>
            </div>
          </section>
        </div>

        <footer className="rvw-footer">
          <div className="rvw-foot-block rvw-foot-client">
            <span className="rvw-foot-label">Cliente</span>
            <span className="rvw-foot-strong" title={clientName}>
              {clientName}
            </span>
            <span className="rvw-chip">
              <span aria-hidden>{deliveryIcon}</span>
              {deliveryLabel}
            </span>
          </div>

          <div className="rvw-foot-block rvw-foot-stats" aria-label="Resumen de preparación">
            <span className="rvw-foot-stat">
              <span className="rvw-dot rvw-dot--yes" aria-hidden />
              <strong>
                {preparedCount} de {availableCount}
              </strong>{' '}
              Preparados
            </span>
            {unavailableCount > 0 && (
              <span className="rvw-foot-stat">
                <span className="rvw-dot rvw-dot--no" aria-hidden />
                <strong>{unavailableCount}</strong> No disp.
              </span>
            )}
            <span className={`rvw-foot-stat${pendingCount > 0 ? ' rvw-foot-stat--warn' : ''}`}>
              <span className="rvw-dot rvw-dot--pending" aria-hidden />
              <strong>{pendingCount}</strong> Por preparar
            </span>
          </div>

          <div className="rvw-foot-block rvw-foot-totals">
            <span className="rvw-foot-total rvw-foot-total--main">
              <span className="rvw-foot-label">Total a entregar</span>
              <span className="rvw-foot-total-value">{formatPrice(totalToDeliver)}</span>
            </span>
          </div>

          <div className="rvw-footer-actions">
            <button type="button" className="rvw-btn rvw-btn--secondary" onClick={onClose} disabled={submitting}>
              Cancelar
            </button>
            <button
              type="button"
              className="rvw-btn rvw-btn--primary"
              onClick={handleMarkReadyClick}
              disabled={!allPrepared || submitting}
              title={allPrepared ? undefined : 'Marca todos los productos como preparados para continuar.'}
            >
              {submitting ? 'Procesando…' : readyButtonLabel}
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
      onClick={(e) => e.target === e.currentTarget && onClose?.()}
      onKeyDown={handleOverlayKeyDown}
    >
      <div className="rvw-modal" role="dialog" aria-modal="true" aria-labelledby="prp-title">
        <header className="rvw-header">
          <div className="rvw-header-main">
            <h2 id="prp-title" className="rvw-title">
              Preparar pedido
              {order && <span className="rvw-title-folio rvw-title-folio--prep">Pedido #{order.id}</span>}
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

          <button type="button" className="rvw-close" onClick={onClose} aria-label="Cerrar">
            <IoClose aria-hidden />
          </button>
        </header>

        {renderContent()}
      </div>

      {confirmOpen && (
        <div className="rvw-layer" role="presentation">
          <div className="rvw-dialog" role="alertdialog" aria-modal="true" aria-labelledby="prp-confirm-title">
            <h3 id="prp-confirm-title" className="rvw-confirm-title">
              ¿Continuar?
            </h3>
            <p className="rvw-confirm-text">{readyConfirmMessage}</p>
            <div className="rvw-confirm-total">
              <span>Total a entregar</span>
              <strong>{formatPrice(totalToDeliver)}</strong>
            </div>
            <div className="rvw-confirm-actions">
              <button
                type="button"
                className="rvw-btn rvw-btn--secondary"
                onClick={() => setConfirmOpen(false)}
                disabled={submitting}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="rvw-btn rvw-btn--primary"
                onClick={() => void handleConfirmMarkReady()}
                disabled={submitting}
                autoFocus
              >
                {submitting ? 'Procesando…' : 'Sí, continuar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default OnlineStorePreparationModal;
