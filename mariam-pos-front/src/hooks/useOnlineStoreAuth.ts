import { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import {
  loginOnlineStore,
  removeOnlineStoreToken,
  getOnlineStoreUser,
  isOnlineStoreAuthenticated,
  ONLINE_STORE_UNAUTHORIZED_EVENT,
} from '../api/onlineStoreOrders';
import { useOnlineStoreConfig } from './useOnlineStoreConfig';

export const OFFLINE_LOGIN_MESSAGE = 'Revisa tu conexión a Internet.';

type OnlineStoreUser = Record<string, unknown> | null;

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

export interface UseOnlineStoreAuthResult {
  isAuthenticated: boolean;
  user: OnlineStoreUser;
  email: string;
  password: string;
  setEmail: (value: string) => void;
  setPassword: (value: string) => void;
  loginLoading: boolean;
  loginError: string | null;
  browserOnline: boolean;
  login: (e?: React.FormEvent) => Promise<void>;
  logout: () => void;
}

/**
 * Encapsula el login/logout contra la API de tienda en línea (compartida con recargas).
 * Reutiliza el token en localStorage: si el cajero ya inició sesión en otro módulo,
 * `isAuthenticated` arranca en true.
 */
export function useOnlineStoreAuth(): UseOnlineStoreAuthResult {
  // Usuario y contraseña se precargan desde la configuración de tienda online por
  // sucursal (OnlineStoreConfig.username / password) para que el cajero solo
  // tenga que pulsar "Iniciar sesión". La contraseña se muestra oculta.
  const { username: configUsername, password: configPassword } = useOnlineStoreConfig();

  const [isAuthenticated, setIsAuthenticated] = useState(() => isOnlineStoreAuthenticated());
  const [user, setUser] = useState<OnlineStoreUser>(() => getOnlineStoreUser());
  const [email, setEmailState] = useState('');
  const [password, setPasswordState] = useState('');
  // Marcan si el cajero ya editó los campos manualmente, para no pisarlos al
  // resolver la config de forma asíncrona.
  const [emailTouched, setEmailTouched] = useState(false);
  const [passwordTouched, setPasswordTouched] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [browserOnline, setBrowserOnline] = useState(
    () => globalThis.navigator?.onLine ?? true,
  );

  // Envoltorio de setEmail: cualquier edición manual marca `emailTouched`.
  const setEmail = useCallback((value: string) => {
    setEmailTouched(true);
    setEmailState(value);
  }, []);

  const setPassword = useCallback((value: string) => {
    setPasswordTouched(true);
    setPasswordState(value);
  }, []);

  // Restablece el formulario a los valores de la config (tras login/logout/401).
  const resetForm = useCallback(() => {
    setEmailState(configUsername ?? '');
    setPasswordState(configPassword ?? '');
    setEmailTouched(false);
    setPasswordTouched(false);
  }, [configUsername, configPassword]);

  // Prellena el email con el username de la config cuando resuelve, salvo que el
  // cajero ya haya escrito algo en el campo.
  useEffect(() => {
    if (!emailTouched && configUsername) {
      setEmailState(configUsername);
    }
  }, [configUsername, emailTouched]);

  // Igual para la contraseña guardada en la config.
  useEffect(() => {
    if (!passwordTouched && configPassword) {
      setPasswordState(configPassword);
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

  const login = useCallback(
    async (e?: React.FormEvent) => {
      e?.preventDefault();
      setLoginError(null);

      if (globalThis.navigator?.onLine === false) {
        setLoginError(OFFLINE_LOGIN_MESSAGE);
        return;
      }

      setLoginLoading(true);
      try {
        const response = await loginOnlineStore(email, password);
        setUser(response.user as Record<string, unknown>);
        setIsAuthenticated(true);
        resetForm();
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
    },
    [email, password, resetForm],
  );

  const logout = useCallback(() => {
    removeOnlineStoreToken();
    setIsAuthenticated(false);
    setUser(null);
    resetForm();
    setLoginError(null);
  }, [resetForm]);

  // Desloguea la UI en el acto cuando el interceptor detecta un 401 (token expirado).
  useEffect(() => {
    const handleUnauthorized = () => {
      setIsAuthenticated(false);
      setUser(null);
      resetForm();
    };
    globalThis.addEventListener?.(ONLINE_STORE_UNAUTHORIZED_EVENT, handleUnauthorized);
    return () => {
      globalThis.removeEventListener?.(ONLINE_STORE_UNAUTHORIZED_EVENT, handleUnauthorized);
    };
  }, [resetForm]);

  return {
    isAuthenticated,
    user,
    email,
    password,
    setEmail,
    setPassword,
    loginLoading,
    loginError,
    browserOnline,
    login,
    logout,
  };
}
