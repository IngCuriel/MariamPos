import axios from 'axios';

/** Evento global emitido cuando el backend responde 401 (token inválido/expirado). */
export const ONLINE_STORE_UNAUTHORIZED_EVENT = 'online-store-unauthorized';

/**
 * Valor por defecto TRANSITORIO de la baseURL del cliente axios.
 *
 * La URL real proviene de la configuración de tienda online por sucursal
 * (`OnlineStoreConfig.apiUrl`) y se inyecta vía `setOnlineStoreApiBaseUrl`
 * cuando `useOnlineStoreConfig` resuelve la config. Este default evita dejar
 * el cliente sin baseURL (inoperable) mientras el hook aún no corre; una vez
 * que la config se resuelve, este valor queda sobreescrito (Req 6.1).
 */
const DEFAULT_ONLINE_STORE_API_URL = 'https://mariam-pos-web-api.onrender.com/api';
// const DEFAULT_ONLINE_STORE_API_URL = 'http://localhost:4000/api';

export const onlineStoreClient = axios.create({
  baseURL: DEFAULT_ONLINE_STORE_API_URL,
  timeout: 30000,
  headers: {
    'Content-Type': 'application/json',
  },
});

/**
 * Actualiza la baseURL del cliente axios existente SIN recrear la instancia,
 * preservando interceptores y estado ya configurados (Req 6.1, 6.3).
 *
 * @param url URL del API de tienda online resuelta desde la config, o `null`
 *            para volver a un estado sin baseURL explícita.
 */
export const setOnlineStoreApiBaseUrl = (url: string | null): void => {
  onlineStoreClient.defaults.baseURL = url ?? undefined;
};

onlineStoreClient.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('online_store_token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error),
);

onlineStoreClient.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      console.error('Token inválido o expirado para la tienda online');
      // Limpia token + user y notifica a la UI para que desloguee en el acto.
      removeOnlineStoreToken();
      globalThis.dispatchEvent?.(new Event(ONLINE_STORE_UNAUTHORIZED_EVENT));
    }
    return Promise.reject(error);
  },
);

function mapAxiosError(error: unknown, fallback: string): Error {
  if (axios.isAxiosError(error)) {
    const msg = error.response?.data?.error;
    return new Error(typeof msg === 'string' ? msg : fallback);
  }
  if (error instanceof Error) return error;
  return new Error(fallback);
}

export interface StoreOrderItem {
  id: number;
  productId: number | null;
  /**
   * Código (SKU) del producto en el catálogo. Es el identificador de negocio
   * estable usado para resolver el producto local correspondiente al cobrar un
   * pedido online (el `productId` es el id de la tienda y NO coincide con el id
   * local). La API online lo incluye por ítem; puede faltar en pedidos antiguos.
   */
  code?: string | null;
  productName: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
  isAvailable?: boolean | null;
  confirmedQuantity?: number | null;
  presentationName?: string | null;
  presentationQuantity?: number | null;
  /** Online store product ids suggested as alternatives (unavailable items only). */
  suggestedProductIds?: number[];
  /** Suggested alternatives resolved by the API (only products still on sale). */
  suggestedProducts?: SuggestedProduct[];
}

/** Online store product offered to the customer as an alternative. */
export interface SuggestedProduct {
  id: number;
  code?: string | null;
  name: string;
  price: number;
  isPromo?: boolean;
  promoPrice?: number | null;
  promoEndsAt?: string | null;
  unitAbbreviation?: string | null;
  imageUrl?: string | null;
  hasOptions?: boolean;
}

export interface StoreDeliveryType {
  id: number;
  code?: string;
  name?: string;
}

export interface StoreOrder {
  id: number;
  folio?: string;
  total: number;
  status: string;
  notes?: string | null;
  /** Origen: ej. online_pickup | local_delivery (catálogo tienda online). */
  orderAvailability?: string | null;
  createdAt: string;
  updatedAt?: string;
  readyAt?: string | null;
  deliveredAt?: string | null;
  /** Dirección de envío (envío a domicilio), viene del API al confirmar el cliente. */
  deliveryAddress?: string | null;
  /** Ubicación exacta (snapshot) elegida por el cliente al confirmar. */
  deliveryLatitude?: number | null;
  deliveryLongitude?: number | null;
  deliveryCost?: number | null;
  /** "Sobre pedido": estimated date-time when the whole order will be available. */
  estimatedAvailableAt?: string | null;
  items: StoreOrderItem[];
  branch?: { id: number; name: string } | null;
  user?: { id: number; name?: string; email?: string };
  deliveryType?: StoreDeliveryType | null;
}

export interface OrdersPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNext: boolean;
  hasPrev: boolean;
}

export interface OrdersPageResponse {
  orders: StoreOrder[];
  pagination: OrdersPagination;
}

export interface OnlineStoreOrdersDateRange {
  /** YYYY-MM-DD: inicio del día en América/Ciudad de México (API). */
  dateFrom: string;
  /** YYYY-MM-DD: fin del día en América/Ciudad de México (API). */
  dateTo: string;
  /**
   * Campo del pedido usado para el rango en el API.
   * `deliveredAt` = día de entrega; `createdAt` = día de creación (por defecto si no se envía).
   */
  dateField?: 'createdAt' | 'deliveredAt';
}

export async function fetchOnlineStoreOrdersPage(
  status: string | undefined,
  page = 1,
  limit = 100,
  dateRange?: OnlineStoreOrdersDateRange | null,
): Promise<OrdersPageResponse> {
  try {
    const params: Record<string, string | number> = { page, limit };
    if (status) params.status = status;
    if (dateRange?.dateFrom) params.dateFrom = dateRange.dateFrom;
    if (dateRange?.dateTo) params.dateTo = dateRange.dateTo;
    if (dateRange?.dateField) params.dateField = dateRange.dateField;
    const { data } = await onlineStoreClient.get<OrdersPageResponse>('/orders', { params });
    return data;
  } catch (error: unknown) {
    throw mapAxiosError(error, 'Error al obtener pedidos');
  }
}

export async function fetchOnlineStoreOrderById(id: string | number): Promise<StoreOrder> {
  try {
    const { data } = await onlineStoreClient.get<StoreOrder>(`/orders/${id}`);
    return data;
  } catch (error: unknown) {
    throw mapAxiosError(error, 'Error al obtener el pedido');
  }
}

export interface ReviewAvailabilityItemPayload {
  itemId: number;
  isAvailable: boolean;
  confirmedQuantity: number;
  /** Alternatives for an unavailable item (max 3). Omitted when there are none. */
  suggestedProductIds?: number[];
}

/** Raw product shape returned by GET /products/all (only the fields used here). */
interface OnlineCatalogProduct {
  id: number;
  code?: string | null;
  name: string;
  price: number;
  isPromo?: boolean;
  promoPrice?: number | null;
  promoEndsAt?: string | null;
  unitAbbreviation?: string | null;
  icon?: string | null;
  productAvailability?: string | null;
  images?: Array<{ url: string }>;
}

/**
 * Searches the ONLINE STORE catalog by name or code (for suggesting
 * alternatives). Only products visible in the store and not "in_store_only".
 */
export async function searchOnlineStoreProducts(
  search: string,
  branchId?: number | null,
  limit = 12,
): Promise<SuggestedProduct[]> {
  const term = search.trim();
  if (!term) return [];
  try {
    const params: Record<string, string> = {
      search: term,
      searchByCode: 'true',
      showInStoreOnly: 'true',
      limit: String(limit),
    };
    if (branchId != null) params.branchId = String(branchId);
    const { data } = await onlineStoreClient.get<{ products?: OnlineCatalogProduct[] } | OnlineCatalogProduct[]>(
      '/products/all',
      { params },
    );
    const list = Array.isArray(data) ? data : data?.products ?? [];
    return list
      .filter((p) => p.productAvailability !== 'in_store_only')
      .map((p) => ({
        id: p.id,
        code: p.code ?? null,
        name: p.name,
        price: p.price,
        isPromo: p.isPromo,
        promoPrice: p.promoPrice,
        promoEndsAt: p.promoEndsAt,
        unitAbbreviation: p.unitAbbreviation ?? null,
        imageUrl: p.images?.[0]?.url ?? p.icon ?? null,
      }));
  } catch (error: unknown) {
    throw mapAxiosError(error, 'Error al buscar productos de la tienda');
  }
}

export interface ReviewAvailabilityOptions {
  /**
   * "Sobre pedido": ISO date-time when the whole order is expected to be
   * available. Omitted => same request body as before (no estimated date).
   */
  estimatedAvailableAt?: string | null;
}

export async function reviewOnlineStoreOrderAvailability(
  orderId: number,
  items: ReviewAvailabilityItemPayload[],
  options: ReviewAvailabilityOptions = {},
): Promise<StoreOrder> {
  try {
    const body: { items: ReviewAvailabilityItemPayload[]; estimatedAvailableAt?: string } = { items };
    if (options.estimatedAvailableAt) {
      body.estimatedAvailableAt = options.estimatedAvailableAt;
    }
    const { data } = await onlineStoreClient.post<{ order: StoreOrder }>(
      `/orders/${orderId}/review-availability`,
      body,
    );
    return data.order;
  } catch (error: unknown) {
    throw mapAxiosError(error, 'Error al confirmar disponibilidad');
  }
}

export async function markOnlineStoreOrderReady(orderId: number): Promise<StoreOrder> {
  try {
    const { data } = await onlineStoreClient.post<{ order: StoreOrder }>(
      `/orders/${orderId}/mark-ready`,
      {},
    );
    return data.order;
  } catch (error: unknown) {
    throw mapAxiosError(error, 'Error al marcar como listo');
  }
}

export async function patchOnlineStoreOrderStatus(
  orderId: number,
  status: string,
  deliveredAt?: string,
): Promise<StoreOrder> {
  try {
    const body = deliveredAt != null ? { status, deliveredAt } : { status };
    const { data } = await onlineStoreClient.patch<{ order: StoreOrder }>(
      `/orders/${orderId}/status`,
      body,
    );
    return data.order;
  } catch (error: unknown) {
    throw mapAxiosError(error, 'Error al actualizar estado');
  }
}

export async function cancelOnlineStoreOrder(orderId: number, reason: string): Promise<StoreOrder> {
  try {
    const { data } = await onlineStoreClient.post<{ order: StoreOrder }>(`/orders/${orderId}/cancel`, {
      reason: String(reason).trim(),
    });
    return data.order;
  } catch (error: unknown) {
    throw mapAxiosError(error, 'Error al cancelar el pedido');
  }
}

export interface StoreProductPreview {
  id: number;
  name: string;
  code?: string | null;
  icon?: string | null;
  images?: Array<{ url: string }>;
}

export async function fetchOnlineStoreProductById(productId: number): Promise<StoreProductPreview> {
  try {
    const { data } = await onlineStoreClient.get<StoreProductPreview>(`/products/${productId}`);
    return data;
  } catch (error: unknown) {
    throw mapAxiosError(error, 'Error al obtener el producto');
  }
}

export const setOnlineStoreToken = (token: string): void => {
  localStorage.setItem('online_store_token', token);
};

export const getOnlineStoreToken = (): string | null => {
  return localStorage.getItem('online_store_token');
};

export const removeOnlineStoreToken = (): void => {
  localStorage.removeItem('online_store_token');
  localStorage.removeItem('online_store_user');
};

export const loginOnlineStore = async (
  email: string,
  password: string,
): Promise<{ user: Record<string, unknown>; token: string }> => {
  try {
    const response = await onlineStoreClient.post<{ user: Record<string, unknown>; token: string }>(
      '/auth/login',
      { email, password },
    );
    setOnlineStoreToken(response.data.token);
    localStorage.setItem('online_store_user', JSON.stringify(response.data.user));
    return response.data;
  } catch (error: unknown) {
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      throw new Error('Email o contraseña incorrectos');
    }
    throw mapAxiosError(error, 'Error al iniciar sesión');
  }
};

export const getOnlineStoreUser = (): Record<string, unknown> | null => {
  const userStr = localStorage.getItem('online_store_user');
  if (userStr) {
    try {
      return JSON.parse(userStr) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  return null;
};

export const isOnlineStoreAuthenticated = (): boolean => {
  return !!(getOnlineStoreToken() && getOnlineStoreUser());
};
