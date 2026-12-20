import React, { useCallback, useEffect } from "react";
import "../styles/components/pinPad.css";

interface PinPadProps {
  value: string;
  onChange: (value: string) => void;
  /** Se llama con Enter o con el botón ✓ cuando el NIP está completo. */
  onSubmit?: () => void;
  length?: number;
  disabled?: boolean;
  /** Atiende también el teclado físico (dígitos, Backspace, Enter). */
  captureKeyboard?: boolean;
}

/**
 * Teclado numérico táctil para capturar un NIP: los dígitos se muestran
 * enmascarados (•) y se conservan como texto (los ceros a la izquierda cuentan).
 */
const PinPad: React.FC<PinPadProps> = ({
  value,
  onChange,
  onSubmit,
  length = 4,
  disabled = false,
  captureKeyboard = true,
}) => {
  const press = useCallback(
    (digit: string) => {
      if (disabled || value.length >= length) return;
      onChange(value + digit);
    },
    [disabled, value, length, onChange],
  );

  const back = useCallback(() => {
    if (disabled || value.length === 0) return;
    onChange(value.slice(0, -1));
  }, [disabled, value, onChange]);

  const clear = useCallback(() => {
    if (!disabled) onChange("");
  }, [disabled, onChange]);

  const submit = useCallback(() => {
    if (!disabled && value.length === length) onSubmit?.();
  }, [disabled, value, length, onSubmit]);

  useEffect(() => {
    if (!captureKeyboard) return;
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) {
        e.preventDefault();
        press(e.key);
      } else if (e.key === "Backspace") {
        e.preventDefault();
        back();
      } else if (e.key === "Enter") {
        e.preventDefault();
        submit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [captureKeyboard, press, back, submit]);

  return (
    <div className="pinpad" aria-label="Teclado de NIP">
      <div className="pinpad-dots" role="img" aria-label={`${value.length} de ${length} dígitos`}>
        {Array.from({ length }, (_, i) => (
          <span key={i} className={`pinpad-dot ${i < value.length ? "pinpad-dot--filled" : ""}`} />
        ))}
      </div>
      <div className="pinpad-keys">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
          <button key={d} type="button" className="pinpad-key" onClick={() => press(d)} disabled={disabled}>
            {d}
          </button>
        ))}
        <button type="button" className="pinpad-key pinpad-key--muted" onClick={clear} disabled={disabled} aria-label="Borrar todo">
          C
        </button>
        <button type="button" className="pinpad-key" onClick={() => press("0")} disabled={disabled}>
          0
        </button>
        <button type="button" className="pinpad-key pinpad-key--muted" onClick={back} disabled={disabled} aria-label="Borrar un dígito">
          ⌫
        </button>
      </div>
    </div>
  );
};

export default PinPad;
