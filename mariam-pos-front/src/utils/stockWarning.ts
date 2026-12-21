import Swal from "sweetalert2";

const fmt = (n: number) => n.toLocaleString("es-MX", { maximumFractionDigits: 3 });

/**
 * Avisa que no hay existencias registradas suficientes y deja decidir si se vende
 * de todos modos. La venta no se bloquea: el inventario queda en negativo y se
 * compensa solo cuando se registre la compra. Devuelve true si se debe continuar.
 */
export async function confirmSellWithoutStock(input: {
  productName: string;
  available: number;
  required: number;
}): Promise<boolean> {
  const { productName, available, required } = input;
  const after = available - required;
  const result = await Swal.fire({
    icon: "warning",
    title: "Sin existencias registradas",
    html: `
      <p style="margin:0 0 8px;font-weight:600;">${productName.replace(/[<>&]/g, "")}</p>
      <div style="display:inline-grid;grid-template-columns:auto auto;gap:4px 18px;text-align:left;font-size:0.95rem;">
        <span style="color:#6b7280;">En inventario</span><strong>${fmt(available)}</strong>
        <span style="color:#6b7280;">Vas a vender</span><strong>${fmt(required)}</strong>
        <span style="color:#6b7280;">Quedará en</span><strong style="color:#dc2626;">${fmt(after)}</strong>
      </div>
      <p style="margin:12px 0 0;font-size:0.85rem;color:#6b7280;">
        La venta continúa. El faltante se compensa cuando registres la compra.
      </p>`,
    showCancelButton: true,
    confirmButtonText: "Vender de todos modos",
    cancelButtonText: "Cancelar",
    reverseButtons: true,
    focusConfirm: true,
  });
  return result.isConfirmed;
}
