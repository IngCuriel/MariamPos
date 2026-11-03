import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { IoClose, IoLogOutOutline, IoLockClosedOutline } from 'react-icons/io5';
import {
  loginOnlineStore,
  removeOnlineStoreToken,
  getOnlineStoreUser,
  isOnlineStoreAuthenticated,
  ONLINE_STORE_UNAUTHORIZED_EVENT,
} from '../api/onlineStoreOrders';
import { useOnlineStoreConfig } from '../hooks/useOnlineStoreConfig';
import OnlineStoreCajeroPanel from './onlineStore/OnlineStoreCajeroPanel';
import '../styles/components/onlineStoreOrdersModal.css';

interface OnlineStoreModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const OFFLINE_LOGIN_MESSAGE = 'Revisa tu conexión a Internet.';

function isNetworkLoginFailure(err: unknown): boolean {
  if (axios.isAxiosError(err)) {
    if (err.code === 'ERR_NETWORK' || err.code === 'ECONNABORTED') {
      return true;
    }
    if (!err.response && typeof err.message === 'string' && err.message.toLowerCase().includes('network')) {
      return true;
    }
  }
  return false;
}

/** Up to two initials for the user avatar (e.g. "Juan Pérez" -> "JP"). */
function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  return parts
    .slice(0, 2)
    .map((p) => p.charAt(0).toUpperCase())
    .join('');
}

/**
 * Online store module: orders management only.
 *
 * Opens at 90% of the viewport (width and height). When there is no session it
 * shows the login form prefilled with the branch online store credentials;
 * once authenticated it goes straight to the orders panel.
 *
 * Note: the "Recargas y Pines" module of the main menu is a separate component
 * (RechargesModal) and is not affected by this modal.
 */
const OnlineStoreModal: React.FC<OnlineStoreModalProps> = ({ isOpen, onClose }) => {
  const { username: configUsername, password: configPassword } = useOnlineStoreConfig();
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [user, setUser] = useState<Record<string, unknown> | null>(null);

  // Login email and password are prefilled from the online store config
  // (`username` / `password`) so the cashier only has to press "Iniciar sesión".
  // The password input stays type="password" (hidden).
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [emailTouched, setEmailTouched] = useState(false);
  const [passwordTouched, setPasswordTouched] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [browserOnline, setBrowserOnline] = useState(
    () => globalThis.navigator?.onLine ?? true,
  );

  // Sync the session state every time the modal opens.
  useEffect(() => {
    if (!isOpen) return;
    const authenticated = isOnlineStoreAuthenticated();
    setIsAuthenticated(authenticated);
    setUser(authenticated ? (getOnlineStoreUser() as Record<string, unknown> | null) : null);
    setBrowserOnline(globalThis.navigator?.onLine ?? true);
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) return;
    // On close, reset the form back to the config credentials.
    setLoginEmail(configUsername ?? '');
    setLoginPassword(configPassword ?? '');
    setEmailTouched(false);
    setPasswordTouched(false);
    setLoginError(null);
    setLoginLoading(false);
  }, [isOpen, configUsername, configPassword]);

  // Prefill the login email with the config `username` once it resolves, unless
  // the cashier already typed something in the field.
  useEffect(() => {
    if (!emailTouched && configUsername) {
      setLoginEmail(configUsername);
    }
  }, [configUsername, emailTouched]);

  // Same for the stored password, unless the cashier already edited it.
  useEffect(() => {
    if (!passwordTouched && configPassword) {
      setLoginPassword(configPassword);
    }
  }, [configPassword, passwordTouched]);

  useEffect(() => {
    const syncOnline = () => {
      setBrowserOnline(globalThis.navigator?.onLine ?? true);
    };
    globalThis.addEventListener?.('online', syncOnline);
    globalThis.addEventListener?.('offline', syncOnline);
    return () => {
      globalThis.removeEventListener?.('online', syncOnline);
      globalThis.removeEventListener?.('offline', syncOnline);
    };
  }, []);

  // Back to the login screen as soon as the API reports an expired token (401).
  useEffect(() => {
    const handleUnauthorized = () => {
      setIsAuthenticated(false);
      setUser(null);
    };
    globalThis.addEventListener?.(ONLINE_STORE_UNAUTHORIZED_EVENT, handleUnauthorized);
    return () => {
      globalThis.removeEventListener?.(ONLINE_STORE_UNAUTHORIZED_EVENT, handleUnauthorized);
    };
  }, []);

  // Close with Escape, but only when no order sub-modal (review / preparation /
  // delivery / confirm dialogs) is open on top of this one.
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const openModals = globalThis.document?.querySelectorAll('[aria-modal="true"]').length ?? 0;
      if (openModals <= 1) onClose();
    };
    globalThis.addEventListener?.('keydown', onKeyDown);
    return () => globalThis.removeEventListener?.('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);

    if (globalThis.navigator?.onLine === false) {
      setLoginError(OFFLINE_LOGIN_MESSAGE);
      return;
    }

    setLoginLoading(true);
    try {
      const response = await loginOnlineStore(loginEmail, loginPassword);
      setUser(response.user as Record<string, unknown>);
      setIsAuthenticated(true);
      setLoginEmail(configUsername ?? '');
      setLoginPassword(configPassword ?? '');
      setEmailTouched(false);
      setPasswordTouched(false);
    } catch (err: unknown) {
      if (isNetworkLoginFailure(err)) {
        setLoginError(OFFLINE_LOGIN_MESSAGE);
      } else {
        const message = err instanceof Error ? err.message : 'Error al iniciar sesión';
        setLoginError(message);
      }
    } finally {
      setLoginLoading(false);
    }
  };

  const handleLogout = () => {
    removeOnlineStoreToken();
    setIsAuthenticated(false);
    setUser(null);
    setLoginEmail(configUsername ?? '');
    setLoginPassword(configPassword ?? '');
    setEmailTouched(false);
    setPasswordTouched(false);
  };

  if (!isOpen) return null;

  const userName = typeof user?.name === 'string' && user.name.trim() ? user.name : 'Usuario';
  const userEmail = typeof user?.email === 'string' ? user.email : '';

  const renderLogin = () => (
    <div className="osm-login">
      <div className="osm-login-card">
        <div className="osm-login-icon" aria-hidden>
          <IoLockClosedOutline />
        </div>
        <h3 className="osm-login-title">Iniciar sesión</h3>
        <p className="osm-login-subtitle">
          Accede con la cuenta de la tienda online para gestionar los pedidos.
        </p>

        {!browserOnline && (
          <div className="osm-alert osm-alert--warning" role="alert">
            {OFFLINE_LOGIN_MESSAGE}
          </div>
        )}

        {loginError && (
          <div className="osm-alert osm-alert--error" role="alert">
            {loginError}
          </div>
        )}

        <form onSubmit={handleLogin} className="osm-login-form">
          <div className="osm-field">
            <label htmlFor="osm-login-email">Correo electrónico</label>
            <input
              id="osm-login-email"
              type="email"
              value={loginEmail}
              onChange={(e) => {
                setEmailTouched(true);
                setLoginEmail(e.target.value);
              }}
              placeholder="usuario@tienda.com"
              autoComplete="username"
              required
              disabled={loginLoading}
            />
          </div>

          <div className="osm-field">
            <label htmlFor="osm-login-password">Contraseña</label>
            <input
              id="osm-login-password"
              type="password"
              value={loginPassword}
              onChange={(e) => {
                setPasswordTouched(true);
                setLoginPassword(e.target.value);
              }}
              placeholder="Contraseña"
              autoComplete="current-password"
              required
              disabled={loginLoading}
            />
          </div>

          <button
            type="submit"
            className="osm-btn-primary"
            disabled={loginLoading || !browserOnline}
          >
            {loginLoading ? 'Iniciando sesión…' : 'Iniciar sesión'}
          </button>
        </form>
      </div>
    </div>
  );

  return (
    <div className="osm-overlay" onClick={onClose} role="presentation">
      <div
        className="osm-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="osm-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="osm-header">
          <div className="osm-header-brand">
            <span className="osm-header-icon" aria-hidden>
              🛒
            </span>
            <div className="osm-header-text">
              <h2 id="osm-title" className="osm-title">
                Tienda Online
              </h2>
              <p className="osm-subtitle">Gestión de pedidos</p>
            </div>
          </div>

          <div className="osm-header-actions">
            {isAuthenticated && (
              <>
                <div className="osm-user" title={userEmail || userName}>
                  <span className="osm-user-avatar" aria-hidden>
                    {getInitials(userName)}
                  </span>
                  <span className="osm-user-info">
                    <span className="osm-user-name">{userName}</span>
                    {userEmail && <span className="osm-user-email">{userEmail}</span>}
                  </span>
                </div>
                <button type="button" className="osm-btn-ghost" onClick={handleLogout}>
                  <IoLogOutOutline aria-hidden />
                  <span>Cerrar sesión</span>
                </button>
              </>
            )}
            <button type="button" className="osm-close" onClick={onClose} aria-label="Cerrar">
              <IoClose aria-hidden />
            </button>
          </div>
        </header>

        <div className="osm-body">
          {isAuthenticated ? (
            <div className="osm-orders">
              <OnlineStoreCajeroPanel />
            </div>
          ) : (
            renderLogin()
          )}
        </div>
      </div>
    </div>
  );
};

export default OnlineStoreModal;
