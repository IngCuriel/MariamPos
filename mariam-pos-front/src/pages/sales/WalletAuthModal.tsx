import React, { useEffect, useMemo, useRef, useState } from "react";
import { FaWallet } from "react-icons/fa";
import { IoClose } from "react-icons/io5";
import PinPad from "../../components/PinPad";
import {
  chargeWallet,
  isWalletApiError,
  lookupWalletByCard,
  type WalletLookup,
} from "../../api/wallet";
import type { Client, WalletChargeData } from "../../types/index";
import "../../styles/pages/sales/walletAuthModal.css";

interface WalletAuthModalProps {
  /** Monto a descontar del monedero. */
  amount: number;
  branch?: string;
  cashierName?: string;
  /** Cliente de la venta (null = Público en General). */
  client?: Client | null;
  onSuccess: (data: WalletChargeData) => void;
  onCancel: () => void;
}

const PIN_LENGTH = 4;
const money = (n: number) => `$${(n || 0).toFixed(2)}`;

const newChargeId = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;

/**
 * Cobro con monedero en dos pasos: 1) escanear la tarjeta (lector de código de
 * barras = teclado) y confirmar saldo; 2) el cliente teclea su NIP y se cobra.
 * El cobro se aplica AQUÍ, en la API, y devuelve la referencia (WAL-xxxxxx).
 */
const WalletAuthModal: React.FC<WalletAuthModalProps> = ({
  amount,
  branch,
  cashierName,
  client,
  onSuccess,
  onCancel,
}) => {
  const [step, setStep] = useState<"scan" | "pin">("scan");
  const [cardCode, setCardCode] = useState("");
  const [wallet, setWallet] = useState<WalletLookup | null>(null);
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const [linkClient, setLinkClient] = useState(true);
  const scanRef = useRef<HTMLInputElement>(null);
  // Un chargeId por intento de cobro: si hay un timeout y se reintenta, la API no cobra dos veces.
  const chargeIdRef = useRef(newChargeId());

  const hasClient = !!client && client.name.trim().toLowerCase() !== "publico en general";
  const clientLinkedElsewhere = hasClient && !!client?.onlineUserId;
  const linkLabel = hasClient
    ? clientLinkedElsewhere
      ? null
      : `Ligar esta tarjeta con ${client!.name}`
    : "Registrar la venta a nombre del dueño de la tarjeta";

  const insufficient = wallet !== null && wallet.balance + 0.0001 < amount;
  const blockedReason = useMemo(() => {
    if (!wallet) return null;
    if (!wallet.isActive) return "Este monedero está desactivado.";
    if (!wallet.hasPin) return "Este monedero aún no tiene NIP. Pide al administrador que lo defina.";
    if (wallet.lockedUntil) return "Monedero bloqueado temporalmente por NIP incorrecto.";
    return null;
  }, [wallet]);

  useEffect(() => {
    if (step === "scan") {
      const id = window.setTimeout(() => scanRef.current?.focus(), 60);
      return () => window.clearTimeout(id);
    }
  }, [step]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [busy, onCancel]);

  const lookup = async () => {
    const code = cardCode.replace(/\D/g, "");
    if (code.length < 8 || busy) {
      setError("Escanea la tarjeta o escribe el código completo.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const found = await lookupWalletByCard(code);
      setCardCode(code);
      setWallet(found);
      setPin("");
      setLocked(Boolean(found.lockedUntil));
      setStep("pin");
    } catch (err) {
      setError(isWalletApiError(err) ? err.message : "No se pudo consultar el monedero.");
      setCardCode("");
      window.setTimeout(() => scanRef.current?.focus(), 30);
    } finally {
      setBusy(false);
    }
  };

  const charge = async () => {
    if (busy || pin.length !== PIN_LENGTH || !wallet) return;
    setBusy(true);
    setError(null);
    try {
      const result = await chargeWallet({
        cardCode,
        pin,
        amount,
        chargeId: chargeIdRef.current,
        branch,
        cashierName,
      });
      onSuccess({
        chargeId: chargeIdRef.current,
        reference: result.reference,
        amount: result.amount,
        balance: result.balance,
        owner: result.owner,
        linkClient: linkLabel !== null && linkClient,
      });
    } catch (err) {
      setPin("");
      if (!isWalletApiError(err)) {
        setError("No se pudo cobrar con el monedero. Intenta de nuevo.");
      } else if (err.code === "INVALID_PIN") {
        setError(
          `NIP incorrecto.${err.attemptsLeft !== undefined ? ` Intentos restantes: ${err.attemptsLeft}.` : ""}`,
        );
      } else if (err.code === "WALLET_LOCKED") {
        setLocked(true);
        setError(err.message);
      } else if (err.code === "INSUFFICIENT_FUNDS") {
        setWallet((prev) => (prev && err.balance !== undefined ? { ...prev, balance: err.balance } : prev));
        setError(err.message);
      } else if (err.code === "CHARGE_REVERSED") {
        chargeIdRef.current = newChargeId();
        setError("El intento anterior se canceló. Vuelve a teclear el NIP.");
      } else {
        setError(err.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const canCharge = step === "pin" && !busy && !blockedReason && !insufficient && !locked && pin.length === PIN_LENGTH;

  return (
    <div className="wa-overlay" role="presentation">
      <div className="wa-modal" role="dialog" aria-modal="true" aria-labelledby="wa-title">
        <div className="wa-header">
          <h2 id="wa-title" className="wa-title">
            <FaWallet aria-hidden /> Monedero electrónico
          </h2>
          <button type="button" className="wa-close" onClick={onCancel} disabled={busy} aria-label="Cerrar (Esc)">
            <IoClose size={22} />
          </button>
        </div>

        <div className="wa-amount">
          <span>Se cobrará del monedero</span>
          <strong>{money(amount)}</strong>
        </div>

        {step === "scan" && (
          <div className="wa-body">
            <p className="wa-hint">Escanea el código de barras de la tarjeta del cliente.</p>
            <input
              ref={scanRef}
              className="wa-scan"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              placeholder="Código de la tarjeta"
              value={cardCode}
              onChange={(e) => setCardCode(e.target.value.replace(/[^\d]/g, "").slice(0, 20))}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void lookup();
                }
              }}
              disabled={busy}
              aria-label="Código de la tarjeta"
            />
            {error && (
              <div className="wa-error" role="alert">
                {error}
              </div>
            )}
          </div>
        )}

        {step === "pin" && wallet && (
          <div className="wa-body">
            <div className="wa-owner">
              <span className="wa-owner-name">{wallet.ownerName}</span>
              <span className={`wa-balance ${insufficient ? "wa-balance--low" : ""}`}>
                Saldo {money(wallet.balance)}
              </span>
            </div>

            {insufficient && (
              <div className="wa-error" role="alert">
                Saldo insuficiente. Faltan {money(amount - wallet.balance)}. Regresa y paga el resto con otro método
                (Mixto).
              </div>
            )}
            {blockedReason && !insufficient && (
              <div className="wa-error" role="alert">
                {blockedReason}
              </div>
            )}

            {!insufficient && !blockedReason && (
              <>
                <p className="wa-hint">Pide al cliente que teclee su NIP.</p>
                <PinPad
                  value={pin}
                  onChange={setPin}
                  onSubmit={() => void charge()}
                  length={PIN_LENGTH}
                  disabled={busy || locked}
                />
                {error && (
                  <div className="wa-error" role="alert">
                    {error}
                  </div>
                )}
                {linkLabel && (
                  <label className="wa-link">
                    <input type="checkbox" checked={linkClient} onChange={(e) => setLinkClient(e.target.checked)} />
                    <span>{linkLabel}</span>
                  </label>
                )}
                {clientLinkedElsewhere && (
                  <p className="wa-note">Este cliente ya tiene un monedero ligado.</p>
                )}
              </>
            )}
          </div>
        )}

        <div className="wa-footer">
          {step === "pin" ? (
            <button
              type="button"
              className="wa-btn wa-btn--ghost"
              onClick={() => {
                setStep("scan");
                setWallet(null);
                setPin("");
                setError(null);
                setLocked(false);
                setCardCode("");
              }}
              disabled={busy}
            >
              Otra tarjeta
            </button>
          ) : (
            <button type="button" className="wa-btn wa-btn--ghost" onClick={onCancel} disabled={busy}>
              Cancelar
            </button>
          )}
          {step === "scan" ? (
            <button type="button" className="wa-btn wa-btn--primary" onClick={() => void lookup()} disabled={busy || cardCode.length < 8}>
              {busy ? "Buscando…" : "Buscar tarjeta"}
            </button>
          ) : (
            <button type="button" className="wa-btn wa-btn--primary" onClick={() => void charge()} disabled={!canCharge}>
              {busy ? "Cobrando…" : `Cobrar ${money(amount)}`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default WalletAuthModal;
