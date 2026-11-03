import React from 'react';
import type { StoreOrderItem } from '../../api/onlineStoreOrders';
import { getPresentationName } from './orderItemUtils';

/** "📦 Paquete" badge shown next to the product name when it has a presentation. */
const PresentationBadge: React.FC<{ item: StoreOrderItem }> = ({ item }) => {
  const presentation = getPresentationName(item);
  if (!presentation) return null;
  return (
    <span className="rvw-pres" title={`Presentación: ${presentation}`}>
      <span aria-hidden>📦</span>
      {presentation}
    </span>
  );
};

export default PresentationBadge;
