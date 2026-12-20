import React, { useCallback, useEffect, useState } from "react";
import { IoRefresh } from "react-icons/io5";
import type { Product } from "../../types/index";
import { getProductByCode } from "../../api/products";
import { useOnlineStoreConfig } from "../../hooks/useOnlineStoreConfig";
import "../../styles/pages/products/productSyncStatus.css";

type SyncState = "synced" | "pending" | "unknown";

/** "enviado" (o el legado "sincronizado") = ya está en la tienda; cualquier otro valor = pendiente. */
const toSyncState = (syncStatus?: string | null): SyncState => {
  if (!syncStatus) return "unknown";
  return syncStatus === "enviado" || syncStatus === "sincronizado" ? "synced" : "pending";
};

interface ProductSyncStatusProps {
  product: Product;
}

/**
 * Estado de sincronización de un producto con la tienda online (solo lectura).
 *
 * Parte del valor que trae la lista y lo vuelve a leer al montarse, porque la
 * sincronización corre en segundo plano y el dato de la lista puede estar viejo.
 */
const ProductSyncStatus: React.FC<ProductSyncStatusProps> = ({ product }) => {
  const { config, loading: configLoading } = useOnlineStoreConfig();
  const [freshStatus, setFreshStatus] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const code = product.code?.trim() ?? "";

  const refresh = useCallback(async () => {
    if (!code) return;
    setRefreshing(true);
    setRefreshFailed(false);
    try {
      const fresh = await getProductByCode(code);
      if (fresh) setFreshStatus(fresh.syncStatus ?? null);
    } catch {
      setRefreshFailed(true);
    } finally {
      setRefreshing(false);
    }
  }, [code]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const state = toSyncState(freshStatus ?? product.syncStatus);
  // La sincronización solo corre con la tienda habilitada y con URL del API
  // (misma condición que usa el servicio de sincronización del backend).
  const syncActive = Boolean(config?.enabled && config?.apiUrl);
  const showStoreOffNote = !configLoading && !syncActive;

  const content: Record<SyncState, { icon: string; title: string; detail: string }> = {
    synced: {
      icon: "✅",
      title: "Sincronizado",
      detail: "Este producto ya está en la tienda online.",
    },
    pending: {
      icon: "🕒",
      title: "Pendiente de sincronizar",
      detail: syncActive
        ? "Se enviará en la próxima sincronización automática. Cualquier cambio (precio, stock, presentaciones) lo marca como pendiente."
        : "Todavía no se envía a la tienda online.",
    },
    unknown: {
      icon: "❔",
      title: "Sin información",
      detail: "No se pudo determinar el estado de sincronización de este producto.",
    },
  };
  const { icon, title, detail } = content[state];

  return (
    <section className={`pss pss--${state}`} aria-label="Estado de sincronización">
      <div className="pss-main" aria-live="polite">
        <span className="pss-icon" aria-hidden>
          {icon}
        </span>
        <div className="pss-text">
          <span className="pss-label">Tienda online</span>
          <strong className="pss-title">{title}</strong>
          <p className="pss-detail">{detail}</p>
        </div>
      </div>

      {code && (
        <button
          type="button"
          className="pss-refresh"
          onClick={() => void refresh()}
          disabled={refreshing}
          title="Volver a consultar el estado"
          aria-label="Actualizar estado de sincronización"
        >
          <IoRefresh className={refreshing ? "pss-spin" : undefined} aria-hidden />
          {refreshing ? "Actualizando…" : "Actualizar"}
        </button>
      )}

      {refreshFailed && (
        <p className="pss-note pss-note--error" role="alert">
          No se pudo actualizar. Se muestra el último dato cargado.
        </p>
      )}
      {showStoreOffNote && (
        <p className="pss-note">
          La tienda online no está habilitada: no se envían productos. Actívala en 🛒 Configuración de Tienda
          Online.
        </p>
      )}
    </section>
  );
};

export default ProductSyncStatus;
