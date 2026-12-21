// Monedero electrónico: el saldo vive en la API de la tienda online. El POS solo
// consulta, cobra (con NIP), reversa y devuelve. Todas las llamadas usan la sesión
// de tienda online del POS (token del usuario configurado en OnlineStoreConfig).
import axios from "axios";
import {
  getOnlineStoreToken,
  isOnlineStoreAuthenticated,
  loginOnlineStore,
  onlineStoreClient,
  setOnlineStoreApiBaseUrl,
} from "./onlineStoreOrders";
import { getOnlineStoreConfig } from "./onlineStoreConfig";

export type WalletErrorCode =
  | "OFFLINE"
  | "STORE_NOT_CONFIGURED"
  | "STORE_LOGIN_FAILED"
  | "WALLET_NOT_FOUND"
  | "WALLET_INACTIVE"
  | "NO_PIN"
  | "INVALID_PIN"
  | "WALLET_LOCKED"
  | "INSUFFICIENT_FUNDS"
  | "LIMIT_EXCEEDED"
  | "CHARGE_REVERSED"
  | "CHARGE_NOT_FOUND"
  | "ALREADY_REFUNDED"
  | "ALREADY_REVERSED"
  | "WALLET_RESTRICTED"
  | "UNKNOWN";

/** Error con el código que devuelve la API para poder mostrar el mensaje correcto. */
export class WalletApiError extends Error {
  code: WalletErrorCode;
  status?: number;
  attemptsLeft?: number;
  balance?: number;
  lockedUntil?: string;

  constructor(code: WalletErrorCode, message: string, extra: Partial<WalletApiError> = {}) {
    super(message);
    this.name = "WalletApiError";
    this.code = code;
    Object.assign(this, extra);
  }
}

export interface WalletLookup {
  ownerName: string; // enmascarado ("Juan P.")
  balance: number;
  hasPin: boolean;
  isActive: boolean;
  lockedUntil: string | null;
}

export interface WalletOwner {
  userId: number;
  name: string;
  phone: string | null;
}

export interface WalletChargeResult {
  duplicate: boolean;
  reference: string;
  amount: number;
  balance: number;
  owner: WalletOwner;
}

const OFFLINE_MESSAGE = "Sin conexión con la tienda online. El monedero requiere conexión.";

function toWalletError(error: unknown): WalletApiError {
  if (error instanceof WalletApiError) return error;
  if (axios.isAxiosError(error)) {
    if (!error.response) {
      return new WalletApiError("OFFLINE", OFFLINE_MESSAGE);
    }
    const data = error.response.data as
      | { error?: string; code?: WalletErrorCode; attemptsLeft?: number; balance?: number; lockedUntil?: string }
      | undefined;
    return new WalletApiError(data?.code ?? "UNKNOWN", data?.error || "No se pudo completar la operación del monedero.", {
      status: error.response.status,
      attemptsLeft: data?.attemptsLeft,
      balance: data?.balance,
      lockedUntil: data?.lockedUntil,
    });
  }
  return new WalletApiError("UNKNOWN", error instanceof Error ? error.message : "Error desconocido.");
}

/** Asegura baseURL y sesión de tienda online (login silencioso con la config del POS). */
export async function ensureOnlineStoreSession(): Promise<void> {
  if (globalThis.navigator?.onLine === false) throw new WalletApiError("OFFLINE", OFFLINE_MESSAGE);

  const branch = localStorage.getItem("sucursal") ?? "";
  const config = branch ? await getOnlineStoreConfig(branch).catch(() => null) : null;
  if (!config?.enabled || !config.apiUrl) {
    throw new WalletApiError("STORE_NOT_CONFIGURED", "La tienda online no está configurada o habilitada en este POS.");
  }
  setOnlineStoreApiBaseUrl(config.apiUrl);

  if (isOnlineStoreAuthenticated() && getOnlineStoreToken()) return;
  if (!config.username || !config.password) {
    throw new WalletApiError("STORE_LOGIN_FAILED", "Faltan las credenciales de la tienda online en la configuración.");
  }
  try {
    await loginOnlineStore(config.username, config.password);
  } catch (error) {
    const wallet = toWalletError(error);
    if (wallet.code === "OFFLINE") throw wallet;
    throw new WalletApiError("STORE_LOGIN_FAILED", wallet.message || "No se pudo iniciar sesión en la tienda online.");
  }
}

/** Ejecuta la llamada con sesión; si el token venció (401) vuelve a iniciar sesión y reintenta una vez. */
async function withSession<T>(call: () => Promise<T>): Promise<T> {
  await ensureOnlineStoreSession();
  try {
    return await call();
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      await ensureOnlineStoreSession();
      try {
        return await call();
      } catch (retryError) {
        throw toWalletError(retryError);
      }
    }
    throw toWalletError(error);
  }
}

/** Datos mínimos de la tarjeta para que el cajero confirme antes de pedir el NIP. */
export const lookupWalletByCard = (cardCode: string): Promise<WalletLookup> =>
  withSession(async () => {
    const { data } = await onlineStoreClient.get<WalletLookup>(`/wallets/by-card/${encodeURIComponent(cardCode)}`);
    return data;
  });

/** Descuenta del monedero (valida NIP y saldo). `chargeId` evita cobrar dos veces al reintentar. */
export const chargeWallet = (input: {
  cardCode: string;
  pin: string;
  amount: number;
  chargeId: string;
  branch?: string;
  cashierName?: string;
}): Promise<WalletChargeResult> =>
  withSession(async () => {
    const { data } = await onlineStoreClient.post<WalletChargeResult>("/wallets/charge", input);
    return data;
  });

/** Reversa un cobro cuya venta no se pudo guardar. */
export const reverseWalletCharge = (chargeId: string, reason?: string): Promise<{ balance: number }> =>
  withSession(async () => {
    const { data } = await onlineStoreClient.post<{ balance: number }>("/wallets/reverse", { chargeId, reason });
    return data;
  });

/** Devuelve el saldo de un cobro (venta cancelada). */
export const refundWalletCharge = (input: {
  reference: string;
  saleFolio?: string;
  branch?: string;
  cashierName?: string;
}): Promise<{ balance: number; amount: number; duplicate: boolean }> =>
  withSession(async () => {
    const { data } = await onlineStoreClient.post<{ balance: number; amount: number; duplicate: boolean }>(
      "/wallets/refund",
      input,
    );
    return data;
  });

/* ───────────── Consulta de monederos (módulo "Monedero electrónico") ───────────── */

export interface WalletHolder {
  userId: number;
  name: string;
  phone: string | null;
  /** Monedero del personal (ADMIN / SUPER_ADMIN): no se muestra saldo ni movimientos. */
  restricted: boolean;
  cardLast4: string;
  isActive: boolean;
  hasPin: boolean;
  balance: number | null;
  lastMovementAt: string | null;
}

export interface WalletPagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface WalletHolderList {
  summary: { wallets: number; withBalance: number; totalBalance: number };
  data: WalletHolder[];
  pagination: WalletPagination;
}

export type WalletMovementType = "ASSIGN" | "SPEND" | "REFUND" | "REVERSAL" | "ADJUST";

export interface WalletMovement {
  id: number;
  type: WalletMovementType;
  amount: number;
  balanceAfter: number;
  reference: string | null;
  branch: string | null;
  cashierName: string | null;
  saleFolio: string | null;
  note: string | null;
  createdAt: string;
}

export interface WalletMovementList {
  balance: number;
  periodDays: number;
  data: WalletMovement[];
  pagination: WalletPagination;
}

/** Clientes con monedero y su saldo (paginado; el personal viene sin saldo). */
export const listWalletHolders = (params: {
  search?: string;
  page?: number;
  pageSize?: number;
  withBalance?: boolean;
}): Promise<WalletHolderList> =>
  withSession(async () => {
    const { data } = await onlineStoreClient.get<WalletHolderList>("/wallets/pos/list", {
      params: {
        search: params.search || undefined,
        page: params.page ?? 1,
        pageSize: params.pageSize ?? 20,
        withBalance: params.withBalance ? 1 : undefined,
      },
    });
    return data;
  });

/** Movimientos recientes de un monedero (por defecto los últimos 30 días). */
export const getWalletMovements = (
  userId: number,
  params: { days?: number; page?: number; pageSize?: number } = {},
): Promise<WalletMovementList> =>
  withSession(async () => {
    const { data } = await onlineStoreClient.get<WalletMovementList>(`/wallets/pos/${userId}/movements`, {
      params: { days: params.days ?? 30, page: params.page ?? 1, pageSize: params.pageSize ?? 10 },
    });
    return data;
  });

export const isWalletApiError = (error: unknown): error is WalletApiError => error instanceof WalletApiError;
