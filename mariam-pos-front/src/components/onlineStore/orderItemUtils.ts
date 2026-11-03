import type { StoreOrderItem } from '../../api/onlineStoreOrders';

/** Trimmed presentation name of an order item (e.g. "Paquete"), or null. */
export const getPresentationName = (item: StoreOrderItem): string | null =>
  item.presentationName?.trim() || null;

/**
 * Quantity text following the project convention (see OnlineSaleDetailModal):
 * "2 Paquete" when the item has a presentation, plain "2" otherwise.
 */
export const formatItemQuantity = (item: StoreOrderItem, qty: number): string => {
  const presentation = getPresentationName(item);
  return presentation ? `${qty} ${presentation}` : `${qty}`;
};

/** Amount to deliver for an available item (confirmed qty × unit price). */
export const deliverLineTotal = (item: StoreOrderItem): number =>
  (item.confirmedQuantity ?? item.quantity) * item.unitPrice;

/** Sum of {@link deliverLineTotal} over the available items. */
export const computeDeliverTotal = (items: StoreOrderItem[]): number =>
  items.filter((i) => i.isAvailable !== false).reduce((sum, item) => sum + deliverLineTotal(item), 0);

/* ---------- "Sobre pedido": estimated availability date ---------- */

const pad2 = (n: number) => String(n).padStart(2, '0');

/** Local value for an <input type="datetime-local"> ("YYYY-MM-DDTHH:mm"). */
export const toDateTimeLocalValue = (date: Date): string =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(
    date.getMinutes(),
  )}`;

/**
 * Converts a datetime-local value (terminal local time, no timezone) to an ISO
 * string, or null when empty/invalid.
 */
export const dateTimeLocalToIso = (value: string): string | null => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

/** "jueves 5 nov, 10:30 a.m." in Mexico City time, or '' when missing/invalid. */
export const formatEstimatedAvailableAt = (iso?: string | null): string => {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const text = date.toLocaleString('es-MX', {
    timeZone: 'America/Mexico_City',
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  // Capitalize only the first letter ("Jueves 5 nov, 10:00 a.m.").
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/* ---------- Order origin ---------- */

/** `orderAvailability` value for orders from the "Solo tienda online" catalog. */
export const ORDER_AVAILABILITY_ONLINE_PICKUP = 'online_pickup';

/** True when the order is flagged "Solo tienda online" (same rule as the orders list badge). */
export const isOnlineOnlyOrder = (order?: { orderAvailability?: string | null } | null): boolean =>
  order?.orderAvailability === ORDER_AVAILABILITY_ONLINE_PICKUP;

/* ---------- Suggested alternatives ---------- */

/** Max alternatives per unavailable item (mirrors MAX_SUGGESTED_PRODUCTS in the API). */
export const MAX_SUGGESTIONS_PER_ITEM = 3;

/**
 * Price the customer sees: promo price when active (same rule as the store
 * ProductDetail: promoPrice < price and not expired), else the regular price.
 */
export const effectiveSuggestedPrice = (p: {
  price: number;
  isPromo?: boolean;
  promoPrice?: number | null;
  promoEndsAt?: string | null;
}): number => {
  const promoActive =
    p.isPromo === true &&
    p.promoPrice != null &&
    p.promoPrice < (p.price || 0) &&
    (p.promoEndsAt == null || new Date(p.promoEndsAt) > new Date());
  return promoActive ? (p.promoPrice as number) : p.price;
};
