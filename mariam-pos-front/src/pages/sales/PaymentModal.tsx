import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import {
  FaMoneyBillWave,
  FaCreditCard,
  FaGift,
  FaExchangeAlt,
  FaWallet,
  FaArrowLeft,
  FaArrowRight,
  FaCheck,
} from "react-icons/fa";
import { IoClose, IoPersonCircleOutline } from "react-icons/io5";
import Swal from "sweetalert2";
import { createRoot } from "react-dom/client";
import type { ConfirmPaymentData, WalletChargeData } from "../../types/index";
import WalletAuthModal from "./WalletAuthModal";
import { getClientCreditSummary } from "../../api/credits";
import TouchCalculator from "../../components/TouchCalculator";
import "../../styles/pages/sales/paymentCheckout.css";
import type { Client } from "../../types/index";

interface PaymentModalProps {
  total: number;
  client?: Client | null; // Información del cliente para validar crédito
  containersDepositInfo?: {
    total: number;
    count: number;
    details: Array<{ name: string; quantity: number; amount: number }>;
  } | null;
  onClose: () => void;
  onConfirm: (confirmData: ConfirmPaymentData) => void;
  /** Abre el selector de clientes (lo usa "Regalo" cuando no hay cliente). */
  onRequestClient?: () => void;
  /** True mientras otro modal está encima: el teclado no se procesa aquí. */
  suspended?: boolean;
  /**
   * "correction": corregir el método de una venta ya registrada. El efectivo
   * se toma por el total (sin monto recibido, cambio ni crédito).
   */
  mode?: "checkout" | "correction";
  /** Nombre del cliente cuando no hay objeto Client (p. ej. al corregir una venta). */
  clientName?: string;
  /** Título del modal (por defecto "Cobrar venta"). */
  title?: string;
  /**
   * Mostrar en el paso 2 el cliente de la venta con opción de cambiarlo
   * (usa onRequestClient). Sin cliente se muestra "Público en General".
   */
  confirmClient?: boolean;
  /** Texto de apoyo bajo el cliente (p. ej. el cliente original de la venta). */
  clientHint?: string;
  /** El monedero requiere tienda online configurada y conexión. */
  walletEnabled?: boolean;
  /** Sucursal y cajero que se registran en el movimiento del monedero. */
  walletBranch?: string;
  cashierName?: string;
}

type PaymentMethod = "efectivo" | "tarjeta" | "transferencia" | "monedero" | "mixto" | "regalo";
/** Partes de un pago mixto. */
type MixedKey = "cash" | "card" | "transfer" | "wallet";
type MixedRefKey = Exclude<MixedKey, "cash">;
const EMPTY_MIXED_AMOUNTS: Record<MixedKey, string> = { cash: "", card: "", transfer: "", wallet: "" };
const EMPTY_MIXED_REFS: Record<MixedRefKey, string> = { card: "", transfer: "", wallet: "" };
const MIXED_ROWS: Array<{ key: MixedKey; label: string; icon: React.ReactNode }> = [
  { key: "cash", label: "Efectivo", icon: <FaMoneyBillWave /> },
  { key: "card", label: "Tarjeta", icon: <FaCreditCard /> },
  { key: "transfer", label: "Transferencia", icon: <FaExchangeAlt /> },
  { key: "wallet", label: "Monedero", icon: <FaWallet /> },
];
const toAmount = (value: string) => {
  const n = parseFloat(value || "0");
  return Number.isFinite(n) ? n : 0;
};

/** Métodos sin efectivo que se cobran por el monto exacto (referencia opcional). */
const EXACT_NON_CASH_METHODS: PaymentMethod[] = ["tarjeta", "transferencia", "monedero"];
/** Con depósito de envases solo se permite cobrar con efectivo o mixto. */
const DEPOSIT_ALLOWED_METHODS: PaymentMethod[] = ["efectivo", "mixto"];

const METHOD_LABELS: Record<PaymentMethod, string> = {
  efectivo: "Efectivo",
  tarjeta: "Tarjeta",
  transferencia: "Transferencia",
  monedero: "Monedero electrónico",
  mixto: "Mixto",
  regalo: "Regalo",
};

const METHODS: Array<{ key: PaymentMethod; label: string; icon: React.ReactNode }> = [
  { key: "efectivo", label: "Efectivo", icon: <FaMoneyBillWave /> },
  { key: "tarjeta", label: "Tarjeta", icon: <FaCreditCard /> },
  { key: "transferencia", label: "Transferencia", icon: <FaExchangeAlt /> },
  { key: "monedero", label: "Monedero", icon: <FaWallet /> },
  {
    key: "mixto",
    label: "Mixto",
    icon: (
      <span className="pm2-icon-pair">
        <FaMoneyBillWave />
        <FaCreditCard />
      </span>
    ),
  },
  { key: "regalo", label: "Regalo", icon: <FaGift /> },
];
const GRID_COLUMNS = 3;

const money = (n: number) => `$${(n || 0).toFixed(2)}`;

/** "Público en General" (con o sin acento) no cuenta como cliente para regalos. */
const isGeneralPublic = (name?: string | null) =>
  !name ||
  name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase() === "publico en general";

/** Aviso breve en esquina (no bloquea el siguiente cobro). */
const notifySuccessToast = (title: string) => {
  void Swal.fire({
    toast: true,
    position: "top-end",
    icon: "success",
    title,
    timer: 2200,
    showConfirmButton: false,
  });
};

const PaymentModal: React.FC<PaymentModalProps> = ({
  total,
  client,
  containersDepositInfo,
  onClose,
  onConfirm,
  onRequestClient,
  suspended = false,
  mode = "checkout",
  clientName,
  title = "Cobrar venta",
  confirmClient = false,
  clientHint,
  walletEnabled = false,
  walletBranch,
  cashierName,
}) => {
  const isCorrection = mode === "correction";
  const notifySuccess = useCallback(
    (message: string) => {
      if (!isCorrection) notifySuccessToast(message);
    },
    [isCorrection],
  );
  const [step, setStep] = useState<1 | 2>(1);
  const [paymentType, setPaymentType] = useState<PaymentMethod>("efectivo");
  // Se eligió "Regalo" sin cliente: esperando a que se seleccione uno.
  const [awaitingGiftClient, setAwaitingGiftClient] = useState(false);
  // Cobro de monedero en curso (modal de escaneo + NIP). La promesa se resuelve
  // con el cobro ya aplicado o con null si el cajero cancela.
  const [walletRequest, setWalletRequest] = useState<{
    amount: number;
    resolve: (data: WalletChargeData | null) => void;
  } | null>(null);
  const requestWalletCharge = useCallback(
    (amount: number) =>
      new Promise<WalletChargeData | null>((resolve) => setWalletRequest({ amount, resolve })),
    [],
  );
  const [amountReceived, setAmountReceived] = useState<string>("");
  // Pago mixto: monto por método y referencia (opcional) por método sin efectivo.
  const [mixedAmounts, setMixedAmounts] = useState<Record<MixedKey, string>>(EMPTY_MIXED_AMOUNTS);
  const [mixedRefs, setMixedRefs] = useState<Record<MixedRefKey, string>>(EMPTY_MIXED_REFS);
  const [paymentReference, setPaymentReference] = useState<string>("");
  const inputRef = useRef<HTMLInputElement>(null);
  const cashInputRef = useRef<HTMLInputElement>(null);
  const mixedInputRefs = useRef<Partial<Record<MixedKey, HTMLInputElement | null>>>({});
  const referenceInputRef = useRef<HTMLInputElement>(null);
  const nextButtonRef = useRef<HTMLButtonElement>(null);

  const hasContainersDeposit = !!(containersDepositInfo && containersDepositInfo.total > 0);
  const depositTotal = containersDepositInfo?.total || 0;
  const totalNumber = total + depositTotal;
  const received = parseFloat(amountReceived || "0");
  const mixedValues = useMemo<Record<MixedKey, number>>(
    () => ({
      cash: toAmount(mixedAmounts.cash),
      card: toAmount(mixedAmounts.card),
      transfer: toAmount(mixedAmounts.transfer),
      wallet: toAmount(mixedAmounts.wallet),
    }),
    [mixedAmounts],
  );
  const cashReceived = mixedValues.cash;
  const change = paymentType === "efectivo" ? Math.max(received - totalNumber, 0) : 0;
  const totalMixed = mixedValues.cash + mixedValues.card + mixedValues.transfer + mixedValues.wallet;
  const mixedDiff = totalMixed - totalNumber;
  const mixedBalanced = Math.abs(mixedDiff) <= 0.01;
  const isExactNonCash = EXACT_NON_CASH_METHODS.includes(paymentType);

  // Regalo solo con un cliente identificado (no "Público en General").
  const giftClientName = client?.name ?? clientName ?? "";
  const giftAllowed = !isGeneralPublic(giftClientName);

  const isMethodAllowed = useCallback(
    (method: PaymentMethod) => {
      if (hasContainersDeposit && !DEPOSIT_ALLOWED_METHODS.includes(method)) return false;
      if (method === "regalo" && !giftAllowed && !onRequestClient) return false;
      // El monedero se cobra en la API al vender: no aplica al corregir ni sin tienda online.
      if (method === "monedero" && (isCorrection || !walletEnabled)) return false;
      return true;
    },
    [hasContainersDeposit, giftAllowed, onRequestClient, isCorrection, walletEnabled],
  );

  /**
   * Elegir método. "Regalo" sin cliente abre el selector de clientes y queda
   * pendiente; al elegir un cliente válido se selecciona solo.
   */
  const selectMethod = useCallback(
    (method: PaymentMethod, advance = false) => {
      if (!isMethodAllowed(method)) return;
      if (method === "regalo" && !giftAllowed) {
        setAwaitingGiftClient(true);
        onRequestClient?.();
        return;
      }
      setPaymentType(method);
      if (advance) setStep(2);
    },
    [isMethodAllowed, giftAllowed, onRequestClient],
  );

  const disabledReason = (method: PaymentMethod) =>
    method === "monedero" && isCorrection
      ? "El monedero se cobra al vender; no se puede asignar al corregir un pago"
      : method === "monedero" && !walletEnabled
        ? "El monedero requiere tienda online configurada y conexión a internet"
        : hasContainersDeposit && !DEPOSIT_ALLOWED_METHODS.includes(method)
      ? "Con depósito de envases solo se acepta efectivo o mixto"
      : method === "regalo" && !giftAllowed && !onRequestClient
        ? "Para registrar un regalo selecciona un cliente (no Público en General)"
        : "";

  // Al volver del selector de clientes: si ya hay cliente válido, seleccionar
  // "Regalo"; si se cerró sin elegir (o eligió Público en General), descartar.
  useEffect(() => {
    if (!awaitingGiftClient || suspended) return;
    setAwaitingGiftClient(false);
    if (giftAllowed) {
      setPaymentType("regalo");
    } else {
      void Swal.fire({
        toast: true,
        position: "top-end",
        icon: "info",
        title: "Regalo requiere un cliente distinto de Público en General",
        timer: 2600,
        showConfirmButton: false,
      });
    }
  }, [awaitingGiftClient, suspended, giftAllowed]);

  // Calculadora táctil montada en un contenedor propio.
  const showTouchCalculator = (
    currentValue: string,
    label: string,
    onConfirmValue: (value: string) => void,
  ) => {
    const container = document.createElement("div");
    container.id = "touch-calculator-container";
    document.body.appendChild(container);
    const root = createRoot(container);
    const handleClose = () => {
      root.unmount();
      document.body.removeChild(container);
    };
    root.render(
      <TouchCalculator
        initialValue={currentValue}
        label={label}
        onConfirm={(value) => {
          onConfirmValue(value);
          handleClose();
        }}
        onClose={handleClose}
      />,
    );
  };

  // Limpiar campos al cambiar de método.
  useEffect(() => {
    setAmountReceived("");
    // Con envases, el efectivo del mixto arranca en el mínimo requerido.
    setMixedAmounts({
      ...EMPTY_MIXED_AMOUNTS,
      cash: paymentType === "mixto" && depositTotal > 0 ? depositTotal.toFixed(2) : "",
    });
    setMixedRefs(EMPTY_MIXED_REFS);
    if (paymentType === "efectivo" || paymentType === "regalo") {
      setPaymentReference("");
    }
  }, [paymentType, depositTotal]);

  // Si aparecen envases con un método no permitido, regresar a efectivo.
  useEffect(() => {
    if (!isMethodAllowed(paymentType)) setPaymentType("efectivo");
  }, [isMethodAllowed, paymentType]);

  // Foco según el paso / método.
  useEffect(() => {
    const target =
      step === 1
        ? nextButtonRef
        : paymentType === "efectivo"
          ? isCorrection
            ? nextButtonRef
            : inputRef
          : paymentType === "mixto"
            ? cashInputRef
            : isExactNonCash
              ? referenceInputRef
              : nextButtonRef;
    const id = window.setTimeout(() => {
      target.current?.focus();
      if (target.current instanceof HTMLInputElement) target.current.select();
    }, 60);
    return () => window.clearTimeout(id);
  }, [step, paymentType, isExactNonCash, isCorrection]);

  const goNext = useCallback(() => {
    if (!isMethodAllowed(paymentType)) return;
    setStep(2);
  }, [isMethodAllowed, paymentType]);

  const goBack = useCallback(() => setStep(1), []);

  const focusInput = (ref: React.RefObject<HTMLInputElement | null>) => {
    window.setTimeout(() => {
      ref.current?.focus();
      ref.current?.select();
    }, 10);
  };

  const handleConfirm = useCallback(async () => {
    // Regalo sin cliente identificado (defensa extra; el botón ya lo impide).
    if (paymentType === "regalo" && !giftAllowed) {
      Swal.fire({
        icon: "warning",
        title: "🎁 Selecciona un cliente",
        text: "Para registrar un regalo elige un cliente distinto de Público en General.",
        confirmButtonText: "Entendido",
      });
      return;
    }

    // Envases: solo efectivo o mixto (defensa extra; los botones ya lo impiden).
    if (hasContainersDeposit && !isMethodAllowed(paymentType)) {
      Swal.fire({
        icon: "warning",
        title: "💵 Pago de envases requerido",
        html: `
          <p>El importe de envases (${money(depositTotal)}) debe pagarse en <strong>efectivo</strong>.</p>
          <p style="margin-top: 0.5rem; font-size: 0.9rem; color: #6b7280;">
            Usa "Mixto" para pagar los productos con tarjeta o transferencia y los envases en efectivo.
          </p>
        `,
        confirmButtonText: "Entendido",
        confirmButtonColor: "#059669",
      });
      return;
    }

    if (paymentType === "mixto") {
      const parts = MIXED_ROWS.filter((row) => mixedValues[row.key] > 0);

      if (MIXED_ROWS.some((row) => mixedValues[row.key] < 0)) {
        Swal.fire({
          title: "⚠️ Montos inválidos",
          text: "Los montos no pueden ser negativos.",
          icon: "warning",
          confirmButtonText: "Entendido",
        });
        return;
      }

      if (parts.length === 0) {
        Swal.fire({
          title: "⚠️ Montos requeridos",
          text: "Captura lo que pagó el cliente con cada método.",
          icon: "warning",
          confirmButtonText: "Entendido",
        });
        return;
      }

      if (hasContainersDeposit && cashReceived < depositTotal) {
        Swal.fire({
          icon: "warning",
          title: "💵 Efectivo insuficiente para envases",
          html: `
            <p>El importe de envases (${money(depositTotal)}) debe pagarse completamente en <strong>efectivo</strong>.</p>
            <p style="margin-top: 0.5rem;">
              Efectivo ingresado: <strong>${money(cashReceived)}</strong><br/>
              Requerido para envases: <strong style="color: #dc2626;">${money(depositTotal)}</strong>
            </p>
          `,
          confirmButtonText: "Entendido",
          confirmButtonColor: "#059669",
        });
        return;
      }

      if (Math.abs(totalMixed - totalNumber) > 0.01) {
        Swal.fire({
          title: "💵 Los montos no cuadran",
          html: `
            <p style="margin-top: 0.5rem;">
              ${parts.map((row) => `${row.label}: <strong>${money(mixedValues[row.key])}</strong>`).join("<br/>")}<br/>
              <span style="color: #dc2626;">Suma: <strong>${money(totalMixed)}</strong></span><br/>
              <span style="color: #059669;">Total requerido: <strong>${money(totalNumber)}</strong></span>
            </p>
          `,
          icon: "warning",
          confirmButtonText: "Entendido",
          confirmButtonColor: "#3085d6",
        });
        return;
      }

      // Efectivo que corresponde a productos (efectivo total - envases).
      const cashForProducts = hasContainersDeposit ? Math.max(0, cashReceived - depositTotal) : cashReceived;
      const refOf = (key: MixedRefKey) => (mixedValues[key] > 0 ? mixedRefs[key].trim() || undefined : undefined);

      // Parte en monedero: se cobra aquí (escaneo + NIP) justo antes de confirmar.
      let walletCharge: WalletChargeData | undefined;
      if (mixedValues.wallet > 0) {
        if (isCorrection || !walletEnabled) {
          Swal.fire({
            icon: "warning",
            title: "Monedero no disponible",
            text: isCorrection
              ? "El monedero se cobra al vender; no se puede asignar al corregir un pago."
              : "El monedero requiere tienda online configurada y conexión a internet.",
            confirmButtonText: "Entendido",
          });
          return;
        }
        const charge = await requestWalletCharge(mixedValues.wallet);
        if (!charge) return;
        walletCharge = charge;
      }

      notifySuccess(`Cobro mixto registrado · ${money(totalNumber)}`);
      onConfirm({
        paymentType: "mixto",
        amountReceived: totalNumber,
        change: 0,
        cashAmount: cashForProducts, // Solo efectivo para productos (sin envases)
        cardAmount: mixedValues.card,
        mixedParts: {
          cash: cashForProducts,
          card: mixedValues.card,
          transfer: mixedValues.transfer,
          wallet: mixedValues.wallet,
        },
        mixedReferences: {
          card: refOf("card"),
          transfer: refOf("transfer"),
          wallet: walletCharge?.reference,
        },
        walletCharge,
        containersDepositInfo: containersDepositInfo || null,
      });
      return;
    }

    // Efectivo: vacío = cobro exacto.
    let finalAmount = received;
    if (paymentType === "efectivo" && (isCorrection || amountReceived.trim() === "")) {
      finalAmount = totalNumber;
    }

    if (paymentType === "efectivo" && finalAmount < totalNumber) {
      const missingAmount = totalNumber - finalAmount;

      // ¿El cliente puede cubrir el faltante con crédito?
      if (client && client.allowCredit && client.creditLimit) {
        try {
          const creditSummary = await getClientCreditSummary(client.id);
          const currentPending = creditSummary.totalPending || 0;
          const availableCredit = client.creditLimit - currentPending;

          if (missingAmount <= availableCredit) {
            const { value: useCredit } = await Swal.fire({
              title: "💳 Monto insuficiente",
              html: `
                <p>El monto recibido (${money(finalAmount)}) es menor al total (${money(totalNumber)}).</p>
                <p style="margin-top: 10px;"><strong>Faltante: ${money(missingAmount)}</strong></p>
                <p style="margin-top: 10px;">
                  El cliente tiene crédito disponible (Límite: ${money(client.creditLimit)}, Pendiente: ${money(currentPending)}, Disponible: ${money(availableCredit)})
                </p>
                <p style="margin-top: 10px; color: #059669; font-weight: 600;">
                  ¿Desea finalizar la venta y registrar el faltante como crédito?
                </p>
              `,
              icon: "question",
              showCancelButton: true,
              confirmButtonText: "Sí, usar crédito",
              cancelButtonText: "Cancelar",
              confirmButtonColor: "#059669",
              cancelButtonColor: "#6b7280",
              focusConfirm: false,
              returnFocus: false,
            });

            if (useCredit) {
              notifySuccess(`Venta con crédito · Pagado ${money(finalAmount)}, a crédito ${money(missingAmount)}`);
              onConfirm({
                paymentType,
                amountReceived: finalAmount,
                change: 0,
                creditAmount: missingAmount,
                containersDepositInfo: containersDepositInfo || null,
              });
            } else {
              focusInput(inputRef);
            }
            return;
          }

          Swal.fire({
            title: "❌ Crédito insuficiente",
            html: `
              <p>El monto recibido (${money(finalAmount)}) es menor al total (${money(totalNumber)}).</p>
              <p style="margin-top: 10px;"><strong>Faltante: ${money(missingAmount)}</strong></p>
              <p style="margin-top: 10px; color: #dc2626;">
                El faltante (${money(missingAmount)}) excede el crédito disponible (${money(availableCredit)}).
              </p>
              <p style="margin-top: 10px;">
                Límite de crédito: ${money(client.creditLimit)}<br/>
                Crédito pendiente: ${money(currentPending)}<br/>
                Crédito disponible: ${money(availableCredit)}
              </p>
            `,
            icon: "error",
            confirmButtonText: "Entendido",
            confirmButtonColor: "#dc2626",
            focusConfirm: false,
            returnFocus: false,
          }).then(() => focusInput(inputRef));
          return;
        } catch (error) {
          console.error("Error al obtener créditos del cliente:", error);
          // Si falla, se muestra el aviso normal de monto insuficiente.
        }
      }

      Swal.fire({
        title: "💵 Monto insuficiente",
        text: `El monto recibido (${money(finalAmount)}) es menor al total (${money(totalNumber)}).`,
        icon: "warning",
        confirmButtonText: "Entendido",
        confirmButtonColor: "#3085d6",
        focusConfirm: false,
        returnFocus: false,
      }).then(() => focusInput(inputRef));
      return;
    }

    // Monedero: se cobra aquí (escaneo + NIP); la referencia la da la API.
    let walletCharge: WalletChargeData | undefined;
    if (paymentType === "monedero") {
      const charge = await requestWalletCharge(totalNumber);
      if (!charge) return;
      walletCharge = charge;
    }

    notifySuccess(
      paymentType === "efectivo"
        ? `Cobrado ${money(finalAmount)} · Cambio ${money(change)}`
        : paymentType === "regalo"
          ? "Regalo registrado"
          : `Pago con ${METHOD_LABELS[paymentType].toLowerCase()} registrado`,
    );

    onConfirm({
      paymentType,
      amountReceived: finalAmount,
      change,
      paymentReference: walletCharge
        ? walletCharge.reference
        : isExactNonCash
          ? paymentReference.trim() || undefined
          : undefined,
      walletCharge,
      containersDepositInfo: containersDepositInfo || null,
    });
  }, [
    walletEnabled,
    requestWalletCharge,
    hasContainersDeposit,
    isMethodAllowed,
    paymentType,
    depositTotal,
    cashReceived,
    mixedValues,
    mixedRefs,
    totalMixed,
    totalNumber,
    onConfirm,
    paymentReference,
    containersDepositInfo,
    isExactNonCash,
    giftAllowed,
    received,
    amountReceived,
    client,
    change,
    isCorrection,
    notifySuccess,
  ]);

  // Mover la selección en la cuadrícula saltando métodos deshabilitados.
  const moveSelection = useCallback(
    (delta: number) => {
      setPaymentType((prev) => {
        let index = METHODS.findIndex((m) => m.key === prev);
        for (let i = 0; i < METHODS.length; i++) {
          index = (index + delta + METHODS.length) % METHODS.length;
          if (isMethodAllowed(METHODS[index].key)) return METHODS[index].key;
        }
        return prev;
      });
    },
    [isMethodAllowed],
  );

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Otro modal encima (selector de clientes): el teclado es suyo.
      if (suspended || walletRequest) return;
      // Con una alerta abierta, el teclado es de la alerta.
      if (Swal.isVisible() && !Swal.getPopup()?.classList.contains("swal2-toast")) return;

      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }

      const target = e.target as HTMLElement | null;
      const inField = !!target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA");

      if (step === 1) {
        if (/^[1-6]$/.test(e.key)) {
          e.preventDefault();
          selectMethod(METHODS[Number(e.key) - 1].key);
        } else if (e.key === "ArrowRight" || e.code === "Space") {
          e.preventDefault();
          moveSelection(1);
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          moveSelection(-1);
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          moveSelection(GRID_COLUMNS);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          moveSelection(-GRID_COLUMNS);
        } else if (e.key === "Enter") {
          e.preventDefault();
          // Si quedó "Regalo" en la selección sin cliente, pedir el cliente.
          if (paymentType === "regalo" && !giftAllowed) selectMethod("regalo");
          else goNext();
        }
        return;
      }

      // Paso 2. Enter sobre un botón (Atrás, Completar resto…) ejecuta ese botón.
      if (e.key === "Enter" && target?.tagName === "BUTTON") return;
      if (e.key === "Enter") {
        e.preventDefault();
        void handleConfirm();
      } else if (e.key === "Backspace" && (!inField || (target as HTMLInputElement).value === "")) {
        e.preventDefault();
        goBack();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [step, handleConfirm, onClose, goNext, goBack, moveSelection, selectMethod, suspended, walletRequest, paymentType, giftAllowed]);

  // Campo de monto con botón de calculadora.
  const renderAmountField = (opts: {
    id: string;
    label: React.ReactNode;
    value: string;
    onChange: (value: string) => void;
    inputRef: React.RefObject<HTMLInputElement | null>;
    calculatorLabel: string;
    placeholder?: string;
    hint?: React.ReactNode;
    action?: React.ReactNode;
  }) => (
    <div className="pm2-field">
      <label className="pm2-label" htmlFor={opts.id}>
        {opts.label}
      </label>
      <div className="pm2-input-row">
        <div className="pm2-input-wrap">
          <span className="pm2-input-prefix">$</span>
          <input
            id={opts.id}
            ref={opts.inputRef}
            className="pm2-input"
            type="number"
            step="0.01"
            min="0"
            inputMode="decimal"
            placeholder={opts.placeholder ?? "0.00"}
            value={opts.value}
            onChange={(e) => opts.onChange(e.target.value)}
            onWheel={(e) => e.currentTarget.blur()}
          />
          {opts.action}
        </div>
        <button
          type="button"
          className="pm2-calc-btn"
          title="Abrir calculadora táctil"
          onClick={() =>
            showTouchCalculator(opts.value.replace(/,/g, "") || "0", opts.calculatorLabel, (v) => {
              opts.onChange(v);
              focusInput(opts.inputRef);
            })
          }
        >
          🧮
        </button>
      </div>
      {opts.hint}
    </div>
  );

  const selectedMethod = METHODS.find((m) => m.key === paymentType)!;

  return (
    <>
    <div className={`pm2-overlay ${suspended ? "is-suspended" : ""}`} role="presentation">
      <div
        className={`pm2-modal ${step === 2 && paymentType === "mixto" ? "pm2-modal--wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pm2-title"
      >
        {/* Encabezado + pasos */}
        <div className="pm2-header">
          <h2 id="pm2-title" className="pm2-title">{title}</h2>
          <button type="button" className="pm2-close" onClick={onClose} aria-label="Cerrar (Esc)">
            <IoClose size={22} />
          </button>
        </div>
        <ol className="pm2-steps" aria-label="Pasos del cobro">
          <li className={`pm2-step ${step === 1 ? "is-current" : "is-done"}`}>
            <span className="pm2-step-dot">{step === 1 ? "1" : <FaCheck size={9} />}</span>
            {step === 1 ? "Método de pago" : `Método: ${METHOD_LABELS[paymentType]}`}
          </li>
          <li className={`pm2-step-line ${step === 2 ? "is-done" : ""}`} aria-hidden />
          <li className={`pm2-step ${step === 2 ? "is-current" : ""}`}>
            <span className="pm2-step-dot">2</span>
            Confirmar
          </li>
        </ol>

        <div className="pm2-body">
          {/* Total */}
          <div className={`pm2-total ${step === 2 ? "pm2-total--compact" : ""}`}>
            <span className="pm2-total-label">Total a cobrar</span>
            <span className="pm2-total-value">{money(totalNumber)}</span>
          </div>
          {hasContainersDeposit && (
            <div className="pm2-breakdown">
              <div className="pm2-breakdown-row">
                <span>Subtotal productos</span>
                <span>{money(total)}</span>
              </div>
              <div className="pm2-breakdown-row pm2-breakdown-row--deposit">
                <span>
                  🍺 Depósito de envases <em className="pm2-cash-tag">en efectivo</em>
                </span>
                <span>+{money(depositTotal)}</span>
              </div>
            </div>
          )}

          {step === 1 && (
            <>
              <div className="pm2-methods" role="radiogroup" aria-label="Método de pago">
                {METHODS.map((m, index) => {
                  const allowed = isMethodAllowed(m.key);
                  const active = paymentType === m.key;
                  return (
                    <button
                      key={m.key}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={!allowed}
                      title={allowed ? `${m.label} (tecla ${index + 1})` : disabledReason(m.key)}
                      className={`pm2-method pm2-method--${m.key} ${active ? "is-active" : ""}`}
                      onClick={() => selectMethod(m.key)}
                      onDoubleClick={() => {
                        if (m.key === "regalo" && !giftAllowed) return;
                        selectMethod(m.key, true);
                      }}
                    >
                      <span className="pm2-method-key">{index + 1}</span>
                      <span className="pm2-method-icon">{m.icon}</span>
                      <span className="pm2-method-label">{m.label}</span>
                      {m.key === "regalo" && (
                        <span className="pm2-method-sub">
                          {giftAllowed ? giftClientName : "Elegir cliente"}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              <p className="pm2-hint">
                {hasContainersDeposit
                  ? "Con depósito de envases solo se acepta efectivo o mixto."
                  : "Teclas 1–6 o flechas para elegir · Enter para continuar"}
              </p>
            </>
          )}

          {step === 2 && confirmClient && (
            <div className="pm2-client">
              <span className="pm2-client-icon" aria-hidden>
                <IoPersonCircleOutline />
              </span>
              <div className="pm2-client-info">
                <span className="pm2-client-label">Cliente</span>
                <span className={`pm2-client-name ${giftAllowed ? "" : "is-general"}`}>
                  {giftAllowed ? giftClientName : "Público en General"}
                </span>
                {clientHint && <span className="pm2-client-hint">{clientHint}</span>}
              </div>
              {onRequestClient && (
                <button type="button" className="pm2-client-btn" onClick={onRequestClient}>
                  {giftAllowed ? "Cambiar" : "Seleccionar cliente"}
                </button>
              )}
            </div>
          )}

          {step === 2 && paymentType === "efectivo" && isCorrection && (
            <div className="pm2-summary-chip">
              <span className="pm2-summary-chip-icon">
                <FaMoneyBillWave />
              </span>
              La venta quedará pagada en <strong>efectivo</strong> por {money(totalNumber)}.
            </div>
          )}

          {step === 2 && paymentType === "efectivo" && !isCorrection &&
            renderAmountField({
              id: "pm2-received",
              label: "Monto recibido (opcional)",
              value: amountReceived,
              onChange: setAmountReceived,
              inputRef,
              calculatorLabel: "💰 Monto recibido",
              placeholder: `Vacío = cobro exacto (${totalNumber.toFixed(2)})`,
              hint: (
                <div className="pm2-change">
                  <span>Cambio</span>
                  <strong>{money(change)}</strong>
                </div>
              ),
            })}

          {step === 2 && paymentType === "monedero" && (
            <div className="pm2-summary-chip">
              <span className="pm2-summary-chip-icon">{selectedMethod.icon}</span>
              <span>
                Se descontarán <strong>{money(totalNumber)}</strong> del monedero del cliente. Al confirmar se escanea la
                tarjeta y se captura su NIP.
              </span>
            </div>
          )}

          {step === 2 && isExactNonCash && paymentType !== "monedero" && (
            <div className="pm2-field">
              <div className="pm2-summary-chip">
                <span className="pm2-summary-chip-icon">{selectedMethod.icon}</span>
                Se cobrará <strong>{money(totalNumber)}</strong> con {METHOD_LABELS[paymentType].toLowerCase()}
              </div>
              <label className="pm2-label" htmlFor="pm2-reference">
                Folio / referencia del pago <span className="pm2-optional">opcional</span>
              </label>
              <input
                id="pm2-reference"
                ref={referenceInputRef}
                className="pm2-input pm2-input--text"
                type="text"
                autoComplete="off"
                placeholder={
                  paymentType === "transferencia"
                    ? "Ej: clave de rastreo SPEI, folio de la app…"
                    : "Ej: 004521, últimos 4 dígitos, autorización…"
                }
                value={paymentReference}
                onChange={(e) => setPaymentReference(e.target.value)}
                maxLength={60}
              />
            </div>
          )}

          {step === 2 && paymentType === "mixto" && (
            <div className="pm2-mixed">
              <p className="pm2-mixed-intro">Captura lo que pagó el cliente con cada método. Deja en cero los que no use.</p>
              <div className="pm2-mixed-table" role="group" aria-label="Montos del pago mixto">
                <div className="pm2-mixed-head" aria-hidden>
                  <span>Método</span>
                  <span>Monto</span>
                  <span>Referencia</span>
                </div>
                {MIXED_ROWS.map((row) => {
                  const value = mixedAmounts[row.key];
                  const used = mixedValues[row.key] > 0;
                  const remaining = totalNumber - (totalMixed - mixedValues[row.key]);
                  const setValue = (v: string) => setMixedAmounts((prev) => ({ ...prev, [row.key]: v }));
                  return (
                    <div key={row.key} className={`pm2-mixed-row ${used ? "is-used" : ""}`}>
                      <label className="pm2-mixed-method" htmlFor={`pm2-mixed-${row.key}`}>
                        <span className={`pm2-mixed-icon pm2-mixed-icon--${row.key}`}>{row.icon}</span>
                        <span>
                          {row.label}
                          {row.key === "cash" && hasContainersDeposit && (
                            <span className="pm2-label-note">mín. {money(depositTotal)}</span>
                          )}
                        </span>
                      </label>
                      <div className="pm2-input-wrap">
                        <span className="pm2-input-prefix">$</span>
                        <input
                          id={`pm2-mixed-${row.key}`}
                          ref={(el) => {
                            mixedInputRefs.current[row.key] = el;
                            if (row.key === "cash") cashInputRef.current = el;
                          }}
                          className="pm2-input pm2-input--compact"
                          type="number"
                          step="0.01"
                          min="0"
                          inputMode="decimal"
                          placeholder="0.00"
                          value={value}
                          onChange={(e) => setValue(e.target.value)}
                          onWheel={(e) => e.currentTarget.blur()}
                        />
                        <div className="pm2-mixed-tools">
                          {remaining > 0.009 && !used && (
                            <button
                              type="button"
                              className="pm2-fill-btn pm2-fill-btn--inline"
                              title={`Poner ${money(remaining)} (lo que falta)`}
                              onClick={() => {
                                setValue(remaining.toFixed(2));
                                focusInput({ current: mixedInputRefs.current[row.key] ?? null });
                              }}
                            >
                              Resto
                            </button>
                          )}
                          <button
                            type="button"
                            className="pm2-mini-calc"
                            title="Abrir calculadora táctil"
                            onClick={() =>
                              showTouchCalculator(value.replace(/,/g, "") || "0", `💰 Monto en ${row.label.toLowerCase()}`, (v) => {
                                setValue(v);
                                focusInput({ current: mixedInputRefs.current[row.key] ?? null });
                              })
                            }
                          >
                            🧮
                          </button>
                        </div>
                      </div>
                      {row.key === "cash" ? (
                        <span className="pm2-mixed-noref">—</span>
                      ) : row.key === "wallet" ? (
                        <span className="pm2-mixed-noref" title="La referencia la genera el monedero al cobrar">
                          {used ? "Automática" : "—"}
                        </span>
                      ) : (
                        <input
                          className="pm2-input pm2-input--text pm2-input--compact"
                          type="text"
                          autoComplete="off"
                          aria-label={`Referencia ${row.label.toLowerCase()}`}
                          placeholder={used ? "Opcional" : ""}
                          disabled={!used}
                          value={mixedRefs[row.key as MixedRefKey]}
                          onChange={(e) =>
                            setMixedRefs((prev) => ({ ...prev, [row.key as MixedRefKey]: e.target.value }))
                          }
                          maxLength={60}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
              {hasContainersDeposit && cashReceived < depositTotal && (
                <div className="pm2-field-warning">⚠️ El efectivo debe cubrir al menos {money(depositTotal)} de envases</div>
              )}

              <div className={`pm2-balance ${mixedBalanced ? "is-ok" : "is-off"}`} role="status">
                <span>
                  {mixedBalanced
                    ? "✓ Cuadra"
                    : mixedDiff < 0
                      ? `Faltan ${money(-mixedDiff)}`
                      : `Sobran ${money(mixedDiff)}`}
                </span>
                <strong>
                  {money(totalMixed)} de {money(totalNumber)}
                </strong>
              </div>
            </div>
          )}

          {step === 2 && paymentType === "regalo" && (
            <div className="pm2-summary-chip pm2-summary-chip--gift">
              <span className="pm2-summary-chip-icon">
                <FaGift />
              </span>
              Se registrará como <strong>regalo</strong> a <strong>{giftClientName}</strong> por {money(totalNumber)}. No entra dinero a la caja.
            </div>
          )}
        </div>

        {/* Acciones */}
        <div className="pm2-footer">
          {step === 1 ? (
            <>
              <button type="button" className="pm2-btn pm2-btn--ghost" onClick={onClose}>
                Cancelar (Esc)
              </button>
              <button
                ref={nextButtonRef}
                type="button"
                className="pm2-btn pm2-btn--primary"
                onClick={goNext}
                disabled={!isMethodAllowed(paymentType)}
              >
                Siguiente <FaArrowRight size={13} /> <span className="pm2-kbd">Enter</span>
              </button>
            </>
          ) : (
            <>
              <button type="button" className="pm2-btn pm2-btn--ghost" onClick={goBack}>
                <FaArrowLeft size={12} /> Atrás
              </button>
              <button
                ref={paymentType === "regalo" || (isCorrection && paymentType === "efectivo") ? nextButtonRef : undefined}
                type="button"
                className="pm2-btn pm2-btn--primary"
                onClick={() => void handleConfirm()}
              >
                {isCorrection
                  ? "Guardar corrección"
                  : paymentType === "monedero" || (paymentType === "mixto" && mixedValues.wallet > 0)
                    ? "Escanear y cobrar"
                    : "Confirmar cobro"}{" "}
                <span className="pm2-kbd">Enter</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
    {walletRequest && (
      <WalletAuthModal
        amount={walletRequest.amount}
        branch={walletBranch}
        cashierName={cashierName}
        client={client}
        onSuccess={(data) => {
          walletRequest.resolve(data);
          setWalletRequest(null);
        }}
        onCancel={() => {
          walletRequest.resolve(null);
          setWalletRequest(null);
        }}
      />
    )}
    </>
  );
};

export default PaymentModal;
