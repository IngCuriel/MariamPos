import React from 'react';
import { IoCheckmark, IoClose, IoAlert } from 'react-icons/io5';
import type { StoreOrderItem } from '../../api/onlineStoreOrders';
import PresentationBadge from './OrderItemPresentation';
import { formatItemQuantity, deliverLineTotal } from './orderItemUtils';
// Shared `rvw-` order-flow styles (same look as Revisar / Preparar).
import '../../styles/components/onlineStoreReviewModal.css';

export type FlowStep = 'review' | 'preparation' | 'delivery';

interface OrderItemsListProps {
  items: StoreOrderItem[];
  /** Kept for API compatibility with callers; the layout is the same for every step. */
  flowStep: FlowStep;
}

const formatPrice = (price: number) =>
  new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(price ?? 0);

/**
 * Read-only list of the order items for the delivery step:
 * items to deliver first, then the unavailable ones (customer already notified).
 */
const OrderItemsList: React.FC<OrderItemsListProps> = ({ items }) => {
  const availableItems = items.filter((i) => i.isAvailable !== false);
  const unavailableItems = items.filter((i) => i.isAvailable === false);

  const renderName = (item: StoreOrderItem) => {
    const name = item.productName ?? 'Producto';
    return (
      <span className="rvw-item-name-row">
        <span className="rvw-item-name" title={name}>
          {name}
        </span>
        <PresentationBadge item={item} />
      </span>
    );
  };

  return (
    <section className="rvw-products" aria-label="Productos del pedido">
      <div className="rvw-list-wrap">
        <div className="rvw-group-head">
          <span>A entregar</span>
          <span className="rvw-group-count">{availableItems.length}</span>
        </div>

        {availableItems.length === 0 ? (
          <p className="rvw-group-empty">No hay productos disponibles para entregar.</p>
        ) : (
          <ul className="rvw-list">
            {availableItems.map((item, index) => {
              const deliverQty = item.confirmedQuantity ?? item.quantity;
              const isPartial = item.confirmedQuantity != null && item.confirmedQuantity < item.quantity;
              return (
                <li
                  key={item.id ?? `avail-${index}`}
                  className={`rvw-item rvw-item--check rvw-item--deliver${isPartial ? ' rvw-item--partial' : ''}`}
                >
                  <span className={`rvw-check rvw-check--static${isPartial ? ' rvw-check--partial' : ''}`} aria-hidden>
                    {isPartial ? <IoAlert /> : <IoCheckmark />}
                  </span>
                  <div className="rvw-item-main">
                    {renderName(item)}
                    <span className="rvw-item-meta">
                      {isPartial ? (
                        <>
                          Entregar <strong className="rvw-item-meta-warn">{formatItemQuantity(item, deliverQty)}</strong>{' '}
                          de {item.quantity}
                        </>
                      ) : (
                        <>Entregar {formatItemQuantity(item, deliverQty)}</>
                      )}{' '}
                      × {formatPrice(item.unitPrice)}
                    </span>
                  </div>
                  <span className="rvw-item-subtotal">{formatPrice(deliverLineTotal(item))}</span>
                </li>
              );
            })}
          </ul>
        )}

        {unavailableItems.length > 0 && (
          <>
            <div className="rvw-group-head rvw-group-head--no">
              <span>No disponibles</span>
              <span className="rvw-group-count">{unavailableItems.length}</span>
              <span className="rvw-group-note">Cliente notificado</span>
            </div>
            <ul className="rvw-list">
              {unavailableItems.map((item, index) => (
                <li key={item.id ?? `unavail-${index}`} className="rvw-item rvw-item--check rvw-item--unavailable">
                  <span className="rvw-check rvw-check--disabled" aria-hidden>
                    <IoClose />
                  </span>
                  <div className="rvw-item-main">
                    {renderName(item)}
                    <span className="rvw-item-meta">
                      Solicitado {formatItemQuantity(item, item.quantity)} × {formatPrice(item.unitPrice)}
                    </span>
                  </div>
                  <span className="rvw-badge rvw-badge--no">No disponible</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
};

export default OrderItemsList;
