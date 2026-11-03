import { getAxiosClient } from "./axiosClient";

/**
 * Public online store configuration for a branch, as returned by the backend.
 *
 * `hasPassword` reports whether a credential is stored, and `password` carries
 * the decrypted value so the POS can prefill the online store login.
 */
export interface OnlineStoreConfig {
  branch: string;
  enabled: boolean;
  apiUrl: string | null;
  storeName: string | null;
  username: string | null;
  productsEndpoint: string | null;
  salesEndpoint: string | null;
  /** Indicates whether a stored credential exists. */
  hasPassword: boolean;
  /**
   * Decrypted stored password, used only to prefill the online store login.
   * SECURITY: this is plain text exposed by the backend on purpose; never log
   * it or render it outside a `type="password"` input.
   */
  password: string | null;
  /** Automatic, recurring sync of ALL pending sales to the online store API. */
  syncSales: boolean;
  createdAt?: string;
  updatedAt?: string;
}

/**
 * Payload for saving (upserting) a branch configuration.
 *
 * The password is write-only and optional: when omitted, the backend keeps the
 * previously stored credential.
 */
export interface OnlineStoreConfigPayload {
  branch: string;
  enabled: boolean;
  apiUrl?: string | null;
  storeName?: string | null;
  username?: string | null;
  /** Only sent when the admin types a new password. */
  password?: string;
  productsEndpoint?: string | null;
  salesEndpoint?: string | null;
  /** When sync becomes active, the backend starts uploading pending sales right away. */
  syncSales?: boolean;
}

/**
 * Backend response shape for the config endpoints: the public fields plus an
 * `exists` flag that is not part of the exposed configuration type.
 */
type OnlineStoreConfigResponse = OnlineStoreConfig & { exists?: boolean };

/** Extracts the public config fields, dropping the transport-only `exists` flag. */
const toOnlineStoreConfig = (
  data: OnlineStoreConfigResponse
): OnlineStoreConfig => ({
  branch: data.branch,
  enabled: data.enabled,
  apiUrl: data.apiUrl ?? null,
  storeName: data.storeName ?? null,
  username: data.username ?? null,
  productsEndpoint: data.productsEndpoint ?? null,
  salesEndpoint: data.salesEndpoint ?? null,
  hasPassword: Boolean(data.hasPassword),
  password: data.password ?? null,
  syncSales: Boolean(data.syncSales),
  createdAt: data.createdAt,
  updatedAt: data.updatedAt,
});

/**
 * Fetches the online store configuration for a branch.
 *
 * Returns `null` when no configuration exists for the branch (HTTP 404).
 */
export const getOnlineStoreConfig = async (
  branch: string
): Promise<OnlineStoreConfig | null> => {
  try {
    const clientAxios = await getAxiosClient();
    const { data } = await clientAxios.get<OnlineStoreConfigResponse>(
      `/online-store-config/${encodeURIComponent(branch)}`
    );
    return toOnlineStoreConfig(data);
  } catch (error: any) {
    if (error.response?.status === 404) {
      return null;
    }
    throw error;
  }
};

/**
 * Creates or updates (upsert) the online store configuration for a branch.
 */
export const saveOnlineStoreConfig = async (
  payload: OnlineStoreConfigPayload
): Promise<OnlineStoreConfig> => {
  const clientAxios = await getAxiosClient();
  const { data } = await clientAxios.put<OnlineStoreConfigResponse>(
    "/online-store-config",
    payload
  );
  return toOnlineStoreConfig(data);
};
