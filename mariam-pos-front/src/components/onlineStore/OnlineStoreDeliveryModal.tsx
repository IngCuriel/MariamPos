import React, { useState, useEffect, useCallback } from 'react';
import { IoClose, IoCheckmark, IoLocationOutline } from 'react-icons/io5';
import OrderItemsList from './OrderItemsList';
import { computeDeliverTotal, formatEstimatedAvailableAt } from './orderItemUtils';
// Shared `rvw-` order-flow styles (same look as Revisar / Preparar).
import '../../styles/components/onlineStoreReviewModal.css';
import {
  fetchOnlineStoreOrderById,
  patchOnlineStoreOrderStatus,
  cancelOnlineStoreOrder,
  type StoreOrder,
} from '../../api/onlineStoreOrders';
import { ORDER_STATUS } from '../../constants/onlineStoreOrderStatus';
import {
  geocodeAddressForDelivery,
  openStreetMapEmbedUrl,
  formatCoordsForDisplay,
  type GeoPoint,
} from '../../utils/geocodeAddress';

export interface OnlineStoreDeliveryModalProps {
  open: boolean;
  orderId: number | null;
  onClose: () => void;
  onSuccess: (message?: string | null, errorMessage?: string | null) => void;
}

const CANCELLATION_REASONS = [
  { id: 'no_show', label: 'Cliente no se presentó' },
  { id: 'client_refused', label: 'Cliente ya no quiere el pedido' },
  { id: 'wrong_address', label: 'Dirección incorrecta o no encontrada' },
  { id: 'damaged', label: 'Producto dañado o incorrecto' },
  { id: 'other', label: 'Otro' },
] as const;

type Step = 'main' | 'confirm-delivered' | 'cancel' | 'confirm-cancel';

const formatPrice = (price: number) =>
  new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(price ?? 0);

const formatDateTime = (iso?: string | null) => {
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

const OnlineStoreDeliveryModal: React.FC<OnlineStoreDeliveryModalProps> = ({
  open,
  orderId,
  onClose,
  onSuccess,
}) => {
  const [order, setOrder] = useState<StoreOrder | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [step, setStep] = useState<Step>('main');
  const [cancelReasonId, setCancelReasonId] = useState('');
  const [cancelReasonOther, setCancelReasonOther] = useState('');
  const [deliveryGeoPoint, setDeliveryGeoPoint] = useState<GeoPoint | null>(null);
  const [deliveryGeoLoading, setDeliveryGeoLoading] = useState(false);
  const [deliveryDomicilioOpen, setDeliveryDomicilioOpen] = useState(false);

  const loadOrder = useCallback(async () => {
    if (!orderId || !open) return;
    setLoading(true);
    try {
      const data = await fetchOnlineStoreOrderById(orderId);
      setOrder(data);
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
      setStep('main');
      setCancelReasonId('');
      setCancelReasonOther('');
      setDeliveryGeoPoint(null);
      setDeliveryGeoLoading(false);
      setDeliveryDomicilioOpen(false);
    }
  }, [open, orderId, loadOrder]);

  const isDeliveryReady =
    order?.status === ORDER_STATUS.READY_FOR_PICKUP || order?.status === ORDER_STATUS.IN_TRANSIT;
  const isInTransitDelivery =
    order?.status === ORDER_STATUS.IN_TRANSIT && order?.deliveryType?.code === 'delivery';
  const deliveryAddressText = (order?.deliveryAddress ?? '').trim();
  // Coordenadas exactas guardadas en el pedido (snapshot al confirmar). Prioridad sobre el geocoding.
  const orderLat = order?.deliveryLatitude;
  const orderLng = order?.deliveryLongitude;

  useEffect(() => {
    if (!open || !isInTransitDelivery || !deliveryAddressText) {
      setDeliveryGeoPoint(null);
      setDeliveryGeoLoading(false);
      return;
    }
    // Si el pedido ya trae la ubicación exacta del cliente, la usamos directo (sin geocodificar).
    if (typeof orderLat === 'number' && typeof orderLng === 'number') {
      setDeliveryGeoPoint({ lat: orderLat, lng: orderLng });
      setDeliveryGeoLoading(false);
      return;
    }
    // Fallback: geocodificar el texto de la dirección (aproximado) solo si no hay coords.
    let cancelled = false;
    setDeliveryGeoLoading(true);
    setDeliveryGeoPoint(null);
    void geocodeAddressForDelivery(deliveryAddressText).then((pt) => {
      if (cancelled) return;
      setDeliveryGeoPoint(pt);
      setDeliveryGeoLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [open, isInTransitDelivery, deliveryAddressText, orderLat, orderLng]);
  const mapEmbedSrc =
    deliveryAddressText.length > 0 && !deliveryGeoLoading
      ? deliveryGeoPoint
        ? openStreetMapEmbedUrl(deliveryGeoPoint.lat, deliveryGeoPoint.lng)
        : `https://maps.google.com/maps?q=${encodeURIComponent(deliveryAddressText)}&hl=es&z=18&output=embed`
      : null;
  const mapsOpenByAddressUrl =
    deliveryAddressText.length > 0
      ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(deliveryAddressText)}`
      : null;
  const mapsOpenByCoordsUrl = deliveryGeoPoint
    ? `https://www.google.com/maps/search/?api=1&query=${deliveryGeoPoint.lat},${deliveryGeoPoint.lng}`
    : null;
  const wazeNavigateUrl = deliveryGeoPoint
    ? `https://www.waze.com/ul?ll=${deliveryGeoPoint.lat}%2C${deliveryGeoPoint.lng}&navigate=yes`
    : null;
  const items = order?.items || [];
  const deliveryLabel =
    order?.status === ORDER_STATUS.IN_TRANSIT ? 'En camino' : 'Listo para recoger';
  const deliveryIcon = order?.status === ORDER_STATUS.IN_TRANSIT ? '🚚' : '📍';

  const handleOpenConfirmDelivered = () => setStep('confirm-delivered');
  const handleOpenCancel = () => setStep('cancel');
  const handleBackToMain = () => setStep('main');

  const handleConfirmDelivered = async () => {
    if (!order || !isDeliveryReady) return;
    setSubmitting(true);
    try {
      const deliveredAt = new Date().toISOString();
      await patchOnlineStoreOrderStatus(order.id, ORDER_STATUS.COMPLETED, deliveredAt);
      onSuccess?.('Pedido marcado como entregado.');
      onClose?.();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo marcar como entregado.';
      onSuccess?.(null, msg);
    } finally {
      setSubmitting(false);
    }
  };

  const getCancelReasonText = () => {
    if (cancelReasonId === 'other') return cancelReasonOther.trim() || 'Otro';
    const r = CANCELLATION_REASONS.find((x) => x.id === cancelReasonId);
    return r ? r.label : cancelReasonOther.trim() || 'Cancelado';
  };

  const handleConfirmCancel = async () => {
    if (!order || !isDeliveryReady) return;
    const reason = getCancelReasonText();
    if (!reason) {
      onSuccess?.(null, 'Indica un motivo de cancelación.');
      return;
    }
    setSubmitting(true);
    try {
      await cancelOnlineStoreOrder(order.id, reason);
      onSuccess?.('Pedido cancelado.');
      onClose?.();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo cancelar el pedido.';
      onSuccess?.(null, msg);
    } finally {
      setSubmitting(false);
    }
  };

  const canConfirmCancel =
    Boolean(cancelReasonId) && (cancelReasonId !== 'other' || cancelReasonOther.trim().length > 0);

  const handleOverlayKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    // The address dialog sits on top: Escape closes only that layer.
    if (deliveryDomicilioOpen) {
      setDeliveryDomicilioOpen(false);
      return;
    }
    if (step === 'main') onClose?.();
  };

  if (!open) return null;

  let stepTitle = 'Entregar pedido';
  if (step === 'confirm-delivered') stepTitle = '¿Marcar como entregado?';
  else if (step === 'cancel') stepTitle = 'Cancelar pedido';
  else if (step === 'confirm-cancel') stepTitle = '¿Cancelar este pedido?';

  // Display-only summary values.
  const availableCount = items.filter((i) => i.isAvailable !== false).length;
  const unavailableCount = items.length - availableCount;
  const totalToDeliver = computeDeliverTotal(items);
  const clientName = order?.user?.name || order?.user?.email || '—';

  // Shipping only applies to home delivery. Same rule as the sales report
  // (deliveryCostNumber): it counts only when it is a finite number > 0;
  // 0 / null / invalid means free shipping.
  const estimatedLabel = formatEstimatedAvailableAt(order?.estimatedAvailableAt);
  const isHomeDelivery = order?.deliveryType?.code === 'delivery';
  const rawShipping = Number(order?.deliveryCost);
  const shippingCost = isHomeDelivery && Number.isFinite(rawShipping) && rawShipping > 0 ? rawShipping : 0;
  const isFreeShipping = isHomeDelivery && shippingCost === 0;
  // Built from the delivered items + shipping (does not rely on order.total,
  // so shipping is never charged twice).
  const totalToCharge = totalToDeliver + shippingCost;

  /** Breakdown shown to whoever hands over the order and collects the money. */
  const renderChargeBreakdown = () => (
    <div className="rvw-charge">
      <div className="rvw-charge-row">
        <span>Productos</span>
        <span>{formatPrice(totalToDeliver)}</span>
      </div>
      {isHomeDelivery && (
        <div className="rvw-charge-row">
          <span>Envío</span>
          {isFreeShipping ? (
            <span className="rvw-ship rvw-ship--free">Gratis</span>
          ) : (
            <span className="rvw-ship rvw-ship--paid">+ {formatPrice(shippingCost)}</span>
          )}
        </div>
      )}
      <div className="rvw-charge-row rvw-charge-row--total">
        <span>Total a cobrar</span>
        <strong>{formatPrice(totalToCharge)}</strong>
      </div>
    </div>
  );

  const renderState = (message: string) => (
    <div className="rvw-state">
      <p>{message}</p>
      <button type="button" className="rvw-btn rvw-btn--secondary" onClick={onClose}>
        Cerrar
      </button>
    </div>
  );

  /** "Ver domicilio" dialog (address, map, GPS and navigation links). */
  const renderAddressDialog = () => (
    <div
      className="rvw-layer"
      role="presentation"
      onClick={(e) => e.target === e.currentTarget && setDeliveryDomicilioOpen(false)}
    >
      <div
        className="rvw-dialog rvw-dialog--address"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cajero-delivery-domicilio-title"
      >
        <div className="rvw-dialog-header">
          <h3 id="cajero-delivery-domicilio-title">Domicilio de entrega</h3>
          <button
            type="button"
            className="rvw-close"
            onClick={() => setDeliveryDomicilioOpen(false)}
            aria-label="Cerrar domicilio"
            autoFocus
          >
            <IoClose aria-hidden />
          </button>
        </div>
        <section className="rvw-address-body" aria-label="Dirección y mapa">
          {deliveryAddressText ? (
            <>
              <p className="rvw-address-text">
                <span aria-hidden>🏠</span>
                {deliveryAddressText}
              </p>
              <div className="cajero-delivery-modal-map-legend" role="note">
                <span className="cajero-delivery-modal-map-legend-icon" aria-hidden>
                  📍
                </span>
                <div className="cajero-delivery-modal-map-legend-body">
                  <strong className="cajero-delivery-modal-map-legend-title">Ubicación del cliente</strong>
                  <p className="cajero-delivery-modal-map-legend-text">
                    {deliveryGeoLoading
                      ? 'Buscando el punto exacto en el mapa…'
                      : deliveryGeoPoint
                        ? 'La banderita amarilla y negra en el mapa señala el punto de entrega.'
                        : 'No se pudo fijar coordenadas: el mapa es aproximado por la dirección. Confirma en sitio con el cliente.'}
                  </p>
                </div>
              </div>
              <div className="cajero-delivery-modal-map-wrap">
                {deliveryGeoLoading ? (
                  <div className="cajero-delivery-modal-map-loading">
                    <div className="cajero-delivery-modal-map-loading-spinner" aria-hidden />
                    <p>Localizando dirección…</p>
                  </div>
                ) : mapEmbedSrc ? (
                  <iframe
                    title="Mapa de la dirección de entrega"
                    className="cajero-delivery-modal-map-frame"
                    src={mapEmbedSrc}
                    loading="lazy"
                    referrerPolicy="no-referrer-when-downgrade"
                    allowFullScreen
                  />
                ) : null}
              </div>
              {deliveryGeoPoint && (
                <>
                  <p className="cajero-delivery-modal-map-coords">
                    <span className="cajero-delivery-modal-map-coords-label">Coordenadas (GPS):</span>{' '}
                    <code className="cajero-delivery-modal-map-coords-value">
                      {formatCoordsForDisplay(deliveryGeoPoint.lat, deliveryGeoPoint.lng)}
                    </code>
                  </p>
                  <div className="cajero-delivery-modal-map-links-row">
                    {mapsOpenByCoordsUrl && (
                      <a
                        href={mapsOpenByCoordsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="cajero-delivery-modal-map-link"
                      >
                        Abrir punto en Google Maps
                      </a>
                    )}
                    {wazeNavigateUrl && (
                      <a
                        href={wazeNavigateUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="cajero-delivery-modal-map-link"
                      >
                        Navegar con Waze
                      </a>
                    )}
                    {mapsOpenByAddressUrl && (
                      <a
                        href={mapsOpenByAddressUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="cajero-delivery-modal-map-link"
                      >
                        Google Maps (texto dirección)
                      </a>
                    )}
                  </div>
                </>
              )}
              {!deliveryGeoPoint && !deliveryGeoLoading && mapsOpenByAddressUrl && (
                <a
                  href={mapsOpenByAddressUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="cajero-delivery-modal-map-link cajero-delivery-modal-map-link--solo"
                >
                  Abrir dirección en Google Maps
                </a>
              )}
            </>
          ) : (
            <p className="cajero-delivery-modal-route-missing">
              No hay dirección registrada en el pedido. Consulta al cliente o en administración.
            </p>
          )}
        </section>
      </div>
    </div>
  );

  /** Centered card used by the confirm / cancel sub-steps. */
  const renderStepCard = (content: React.ReactNode) => (
    <div className="rvw-body rvw-body--center">
      <div className="rvw-step-card">{content}</div>
    </div>
  );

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
    if (!isDeliveryReady) return renderState('Este pedido no está listo para entrega.');

    if (step === 'confirm-delivered') {
      return renderStepCard(
        <>
          <span className="rvw-step-icon rvw-step-icon--ok" aria-hidden>
            <IoCheckmark />
          </span>
          <p className="rvw-confirm-text">
            Confirma que el cliente recibió el pedido correctamente. Esta acción no se puede deshacer.
          </p>
          {renderChargeBreakdown()}
          {isInTransitDelivery && deliveryAddressText && (
            <p className="rvw-step-address" aria-label="Dirección de entrega">
              <strong>Dirección:</strong> {deliveryAddressText}
              {deliveryGeoPoint && (
                <>
                  <br />
                  <strong>GPS (punto en mapa):</strong>{' '}
                  <code>{formatCoordsForDisplay(deliveryGeoPoint.lat, deliveryGeoPoint.lng)}</code>
                </>
              )}
            </p>
          )}
          <div className="rvw-confirm-actions">
            <button
              type="button"
              className="rvw-btn rvw-btn--secondary"
              onClick={handleBackToMain}
              disabled={submitting}
            >
              Volver
            </button>
            <button
              type="button"
              className="rvw-btn rvw-btn--success"
              onClick={() => void handleConfirmDelivered()}
              disabled={submitting}
              autoFocus
            >
              {submitting ? 'Procesando…' : 'Sí, marcar como entregado'}
            </button>
          </div>
        </>,
      );
    }

    if (step === 'confirm-cancel') {
      return renderStepCard(
        <>
          <span className="rvw-step-icon rvw-step-icon--no" aria-hidden>
            <IoClose />
          </span>
          <p className="rvw-confirm-text">
            Se notificará al cliente. El pedido quedará cancelado con el motivo indicado.
          </p>
          {cancelReasonId && (
            <div className="rvw-reason-preview">
              <span>Motivo</span>
              <strong>{getCancelReasonText()}</strong>
            </div>
          )}
          <div className="rvw-confirm-actions">
            <button
              type="button"
              className="rvw-btn rvw-btn--secondary"
              onClick={() => setStep('cancel')}
              disabled={submitting}
            >
              Volver
            </button>
            <button
              type="button"
              className="rvw-btn rvw-btn--danger"
              onClick={() => void handleConfirmCancel()}
              disabled={submitting}
            >
              {submitting ? 'Procesando…' : 'Sí, cancelar pedido'}
            </button>
          </div>
        </>,
      );
    }

    if (step === 'cancel') {
      return renderStepCard(
        <>
          <p className="rvw-confirm-text">Indica el motivo de la cancelación (el cliente será notificado).</p>
          <fieldset className="rvw-reasons">
            <legend className="rvw-foot-label">Motivo de cancelación</legend>
            {CANCELLATION_REASONS.map((reason) => (
              <label
                key={reason.id}
                className={`rvw-reason${cancelReasonId === reason.id ? ' is-selected' : ''}`}
              >
                <input
                  type="radio"
                  name="cancelReason"
                  value={reason.id}
                  checked={cancelReasonId === reason.id}
                  onChange={() => setCancelReasonId(reason.id)}
                  className="rvw-reason-radio"
                />
                <span>{reason.label}</span>
              </label>
            ))}
          </fieldset>
          {cancelReasonId === 'other' && (
            <div className="rvw-field">
              <label htmlFor="cajero-delivery-other-reason">Escribe el motivo (opcional pero recomendado)</label>
              <textarea
                id="cajero-delivery-other-reason"
                className="rvw-textarea"
                placeholder="Ej: Cliente solicitó cancelación por cambio de domicilio"
                value={cancelReasonOther}
                onChange={(e) => setCancelReasonOther(e.target.value)}
                rows={3}
              />
            </div>
          )}
          <div className="rvw-confirm-actions">
            <button
              type="button"
              className="rvw-btn rvw-btn--secondary"
              onClick={handleBackToMain}
              disabled={submitting}
            >
              Volver
            </button>
            <button
              type="button"
              className="rvw-btn rvw-btn--danger"
              onClick={() => setStep('confirm-cancel')}
              disabled={!canConfirmCancel || submitting}
            >
              Continuar a cancelar
            </button>
          </div>
        </>,
      );
    }

    // Main step
    return (
      <>
        <div className="rvw-body">
          <div className="rvw-context rvw-context--status">
            <span aria-hidden>{deliveryIcon}</span>
            <span className="rvw-context-text">
              <strong>{deliveryLabel}:</strong> Valida los productos antes de entregar.
            </span>
            {isHomeDelivery &&
              (isFreeShipping ? (
                <span className="rvw-ship rvw-ship--free">Envío gratis</span>
              ) : (
                <span className="rvw-ship rvw-ship--paid">Cobrar envío {formatPrice(shippingCost)}</span>
              ))}
            {isInTransitDelivery && (
              <button
                type="button"
                className="rvw-link-btn"
                onClick={() => setDeliveryDomicilioOpen(true)}
                aria-haspopup="dialog"
              >
                <IoLocationOutline aria-hidden />
                Ver domicilio
              </button>
            )}
          </div>

          {estimatedLabel && (
            <div className="rvw-eta">
              <span aria-hidden>📅</span>
              <span>
                Sobre pedido · disponible a partir del <strong>{estimatedLabel}</strong>
              </span>
            </div>
          )}

          <OrderItemsList items={items} flowStep="delivery" />
        </div>

        <footer className="rvw-footer">
          <div className="rvw-foot-block rvw-foot-client">
            <span className="rvw-foot-label">Cliente</span>
            <span className="rvw-foot-strong" title={clientName}>
              {clientName}
            </span>
          </div>

          <div className="rvw-foot-block rvw-foot-stats" aria-label="Resumen de entrega">
            <span className="rvw-foot-stat">
              <span className="rvw-dot rvw-dot--yes" aria-hidden />
              <strong>{availableCount}</strong> A entregar
            </span>
            {unavailableCount > 0 && (
              <span className="rvw-foot-stat">
                <span className="rvw-dot rvw-dot--no" aria-hidden />
                <strong>{unavailableCount}</strong> No disp.
              </span>
            )}
          </div>

          <div className="rvw-foot-block rvw-foot-totals">
            <span className="rvw-foot-total">
              <span className="rvw-foot-label">Productos</span>
              <span className="rvw-foot-total-value">{formatPrice(totalToDeliver)}</span>
            </span>
            {isHomeDelivery && (
              <span className="rvw-foot-total">
                <span className="rvw-foot-label">Envío</span>
                {isFreeShipping ? (
                  <span className="rvw-ship rvw-ship--free">Gratis</span>
                ) : (
                  <span className="rvw-foot-total-value rvw-ship-amount">+ {formatPrice(shippingCost)}</span>
                )}
              </span>
            )}
            <span className="rvw-foot-total rvw-foot-total--main">
              <span className="rvw-foot-label">Total a cobrar</span>
              <span className="rvw-foot-total-value">{formatPrice(totalToCharge)}</span>
            </span>
          </div>

          <div className="rvw-footer-actions">
            <button
              type="button"
              className="rvw-btn rvw-btn--danger-ghost"
              onClick={handleOpenCancel}
              disabled={submitting}
            >
              <IoClose aria-hidden />
              Cancelar pedido
            </button>
            <button
              type="button"
              className="rvw-btn rvw-btn--success"
              onClick={handleOpenConfirmDelivered}
              disabled={submitting}
            >
              <IoCheckmark aria-hidden />
              Marcar como entregado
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
      onClick={(e) => e.target === e.currentTarget && step === 'main' && onClose?.()}
      onKeyDown={handleOverlayKeyDown}
    >
      <div className="rvw-modal" role="dialog" aria-modal="true" aria-labelledby="cajero-delivery-modal-title">
        <header className="rvw-header">
          <div className="rvw-header-main">
            <h2 id="cajero-delivery-modal-title" className="rvw-title">
              {stepTitle}
              {order && <span className="rvw-title-folio rvw-title-folio--delivery">Pedido #{order.id}</span>}
            </h2>
            {order && (
              <p className="rvw-subtitle">
                {clientName}
                {(order.readyAt || order.createdAt) && <> · {formatDateTime(order.readyAt || order.createdAt)}</>}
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

      {deliveryDomicilioOpen && isInTransitDelivery && step === 'main' && renderAddressDialog()}
    </div>
  );
};

export default OnlineStoreDeliveryModal;
