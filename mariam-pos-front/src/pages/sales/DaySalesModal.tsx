import  { useEffect, useState, useCallback } from "react";
import "../../styles/pages/sales/daySalesModal.css";
import type {Sale, ClientCredit, CreditPayment, CashMovement} from '../../types/index'
import { getSalesByDateRange} from '../../api/sales'
import { getCreditsByDateRange, getCreditPaymentsByDateRange } from '../../api/credits'
import { getCashMovementsByDateRange } from '../../api/cashRegister'
import { getContainerDepositsByDateRange, type ClientContainerDeposit } from '../../api/clientContainerDeposits'
import DatePicker, { registerLocale } from "react-datepicker";
import {es} from "date-fns/locale/es";

import "react-datepicker/dist/react-datepicker.css";

import jsPDF from "jspdf";
import html2canvas from "html2canvas";
import Ticket from "./Ticket";
import Swal from "sweetalert2";
import { paymentBreakdown } from "../../utils/paymentMethods";
import { cancellationNoticeHtml } from "../../utils/cancellationInfo";

registerLocale("es", es); // ✅ registra el idioma español

interface DaySalesModalProps {
  onClose?: () => void;
}

export default function DaySalesModal({ onClose }: DaySalesModalProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [selectedSale, setSelectedSale] = useState<Sale | null>(null);
  const [sales, setSales] = useState<Sale[]>([])
  const [dateToday, setDateToday] = useState<Date>(new Date())
  const [credits, setCredits] = useState<ClientCredit[]>([])
  const [creditPayments, setCreditPayments] = useState<CreditPayment[]>([])
  const [cashMovements, setCashMovements] = useState<CashMovement[]>([])
  const [containerDeposits, setContainerDeposits] = useState<ClientContainerDeposit[]>([])
  const [selectedCashRegister, setSelectedCashRegister] = useState<string>(() => {
    return localStorage.getItem('caja') || 'all';
  });
  const [availableCashRegisters, setAvailableCashRegisters] = useState<string[]>([]);

  const loadCashRegisters = async (startDate: string, endDate: string) => {
    try {
      const allSales = await getSalesByDateRange(startDate, endDate);
      // Obtener cajas únicas de las ventas
      const uniqueCashRegisters = Array.from(
        new Set(allSales.map(sale => sale.cashRegister).filter(Boolean))
      ).sort() as string[];
      setAvailableCashRegisters(uniqueCashRegisters);
    } catch (error) {
      console.error("Error al cargar cajas:", error);
    }
  };

  const fetchSalesByDateRange = useCallback(async(startDate:string, endDate:string ) =>{
     try {
        const cashRegisterFilter = selectedCashRegister !== "all" ? selectedCashRegister : undefined;
        const fetchSales = await getSalesByDateRange(startDate, endDate, cashRegisterFilter)
        setSales(fetchSales);
     } catch (error) {
      console.log('Error', error);
     }
  }, [selectedCashRegister]);

   useEffect(() => { 
    if(isOpen) {
      /*const localDate = new Date(dateToday.getTime() - dateToday.getTimezoneOffset() * 60000)
      .toISOString()
      .split("T")[0];*/
      const localDate = dateToday.toLocaleDateString('en-CA'); // YYYY-MM-DD en hora local
      const start = localDate;
      const end = localDate;
      fetchSalesByDateRange(start, end);
      fetchCreditsByDateRange(start, end);
      fetchContainerDepositsByDateRange(start, end);
      fetchCreditPaymentsByDateRange(start, end);
      fetchCashMovementsByDateRange(start, end);
      loadCashRegisters(start, end);
    }
  }, [dateToday, isOpen, fetchSalesByDateRange]);

  const openModal = async () => {
       setIsOpen(true)
  };
  
  // Resumen por método de pago (los mixtos se reparten entre sus partes).
  // Las ventas canceladas se siguen listando, pero no suman en los totales.
  const resumen = sales
    .filter((sale) => sale.status !== "Cancelada")
    .reduce(
      (acc, sale) => {
        const b = paymentBreakdown(sale.paymentMethod, sale.total);
        acc.totalGeneral += sale.total || 0;
        acc.totalEfectivo += b.cash;
        acc.totalTarjeta += b.card;
        acc.totalTransferencia += b.transfer;
        acc.totalMonedero += b.wallet;
        acc.totalRegalo += b.gift;
        acc.totalOtros += b.other;
        return acc;
      },
      {
        totalEfectivo: 0,
        totalTarjeta: 0,
        totalTransferencia: 0,
        totalMonedero: 0,
        totalRegalo: 0,
        totalOtros: 0,
        totalGeneral: 0,
      }
    );

  // Calcular resumen de créditos y abonos
  const resumenCreditos = {
    totalCreditsGenerated: credits.reduce((sum, credit) => sum + (credit.originalAmount || 0), 0),
    creditsCount: credits.length,
    totalPaymentsCash: creditPayments
      .filter(p => p.paymentMethod?.toLowerCase().includes("efectivo"))
      .reduce((sum, p) => sum + (p.amount || 0), 0),
    totalPaymentsCard: creditPayments
      .filter(p => p.paymentMethod?.toLowerCase().includes("tarjeta"))
      .reduce((sum, p) => sum + (p.amount || 0), 0),
    totalPaymentsOther: creditPayments
      .filter(p => {
        const method = p.paymentMethod?.toLowerCase() || "";
        return !method.includes("efectivo") && !method.includes("tarjeta");
      })
      .reduce((sum, p) => sum + (p.amount || 0), 0),
    paymentsCount: creditPayments.length,
  };

  // Calcular resumen de movimientos de efectivo
  const resumenMovimientos = {
    totalEntradas: cashMovements
      .filter(m => m.type === "ENTRADA")
      .reduce((sum, m) => sum + (m.amount || 0), 0),
    totalSalidas: cashMovements
      .filter(m => m.type === "SALIDA")
      .reduce((sum, m) => sum + (m.amount || 0), 0),
    neto: cashMovements.reduce((sum, m) => {
      return sum + (m.type === "ENTRADA" ? (m.amount || 0) : -(m.amount || 0));
    }, 0),
    movementsCount: cashMovements.length,
  };

  // Ventas que generaron un crédito (para marcarlas con badge en la tabla).
  const saleIdsConCredito = new Set(
    credits.map((c) => c.saleId).filter((id): id is number => id != null)
  );

  // Ventas que generaron depósito de envases (para marcarlas con badge).
  const saleIdsConEnvase = new Set(
    containerDeposits.map((d) => d.saleId).filter((id): id is number => id != null)
  );

  const fetchCreditsByDateRange = async(startDate:string, endDate:string ) =>{
     try {
        const fetchCredits = await getCreditsByDateRange(startDate, endDate)
        setCredits(fetchCredits);
     } catch (error) {
      console.log('Error al obtener créditos:', error);
     }
  }

  const fetchContainerDepositsByDateRange = async(startDate:string, endDate:string ) =>{
     try {
        const fetchDeposits = await getContainerDepositsByDateRange(startDate, endDate)
        setContainerDeposits(fetchDeposits);
     } catch (error) {
      console.log('Error al obtener depósitos de envases:', error);
     }
  }

  const fetchCreditPaymentsByDateRange = async(startDate:string, endDate:string ) =>{
     try {
        const fetchPayments = await getCreditPaymentsByDateRange(startDate, endDate)
        setCreditPayments(fetchPayments);
     } catch (error) {
      console.log('Error al obtener abonos:', error);
     }
  }

  const fetchCashMovementsByDateRange = async(_startDate:string, _endDate:string ) =>{
     try {
        const fetchMovements = await getCashMovementsByDateRange(_startDate, _endDate)
        setCashMovements(fetchMovements);
     } catch (error) {
      console.log('Error al obtener movimientos:', error);
     }
  }

  const closeModal = () => {
    setSelectedSale(null);
    setIsOpen(false);
    // Ejecutar callback si existe
    if (onClose) {
      setTimeout(() => {
        onClose();
      }, 100);
    }
  };

  // Función auxiliar para obtener la clase CSS del método de pago
  const getMethodClass = (method?: string): string => {
    if (!method) return "otros";
    const metodo = method.toLowerCase();
    if (metodo.includes("regalo")) return "regalo";
    if (metodo.includes("monedero")) return "monedero";
    if (metodo.includes("transfer") && !metodo.includes("mixto")) return "transferencia";
    if (metodo.includes("efectivo") && !metodo.includes("mixto")) return "efectivo";
    if (metodo.includes("tarjeta") && !metodo.includes("mixto")) return "tarjeta";
    if (metodo.includes("mixto")) return "mixto";
    return "otros";
  };

  // Función auxiliar para obtener el ícono del método de pago
  const getMethodIcon = (method?: string): string => {
    if (!method) return "📋";
    const metodo = method.toLowerCase();
    if (metodo.includes("regalo")) return "🎁";
    if (metodo.includes("monedero")) return "👛";
    if (metodo.includes("mixto") && metodo.includes("transferencia")) return "💵🏦";
    if (metodo.includes("transfer")) return "🏦";
    if (metodo.includes("efectivo") && !metodo.includes("mixto")) return "💵";
    if (metodo.includes("tarjeta") && !metodo.includes("mixto")) return "💳";
    if (metodo.includes("mixto")) return "💵💳";
    return "📋";
  };

  // Función auxiliar para obtener la etiqueta del método de pago
  const getMethodLabel = (method?: string): string => {
    if (!method) return "Desconocido";
    const metodo = method.toLowerCase();
    if (metodo.includes("regalo")) return "Regalo";
    if (metodo.includes("monedero")) return "Monedero";
    if (metodo.includes("transfer") && !metodo.includes("mixto")) return "Transferencia";
    if (metodo.includes("efectivo") && !metodo.includes("mixto")) return "Efectivo";
    if (metodo.includes("tarjeta") && !metodo.includes("mixto")) return "Tarjeta";
    if (metodo.includes("mixto")) return "Mixto";
    return method.length > 20 ? method.substring(0, 20) + "..." : method;
  };

  // Función para generar PDF en tamaño carta con marca de agua
  const generateInvoicePDF = async (sale: Sale): Promise<Blob> => {
    return new Promise((resolve, reject) => {
      try {
        // Crear un contenedor temporal con el ticket mejorado para tamaño carta
        const tempContainer = document.createElement("div");
        tempContainer.style.width = "210mm"; // Ancho carta
        tempContainer.style.height = "auto"; // Altura automática para que crezca con el contenido
        tempContainer.style.padding = "12mm 14mm";
        tempContainer.style.fontFamily = "Arial, sans-serif";
        tempContainer.style.background = "white";
        tempContainer.style.color = "#000";
        tempContainer.style.position = "absolute";
        tempContainer.style.left = "-9999px";
        tempContainer.style.top = "0";
        tempContainer.style.zIndex = "-1";
        tempContainer.style.overflow = "visible"; // Permitir que el contenido se muestre completamente
        document.body.appendChild(tempContainer);

        // Crear el contenido de la nota de venta
        const dateFormat = (date: Date) => {
          const fecha = new Date(date);
          return fecha.toLocaleString("es-MX", {
            timeZone: "America/Mexico_City",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            hour12: true,
          });
        };

        // Escapar HTML para prevenir problemas
        const escapeHtml = (text: string) => {
          const div = document.createElement("div");
          div.textContent = text;
          return div.innerHTML;
        };

        // Calcular total de productos (suma de todas las cantidades) y total de artículos
        const totalProducts = sale?.details?.reduce((sum, item) => sum + (item.quantity || 0), 0) || 0;
        const totalItems = sale?.details?.length || 0;

        const currency = (n: number) =>
          n.toLocaleString("es-MX", { style: "currency", currency: "MXN" });
        const hasReceived = sale.amountReceived != null;
        // Monto que quedó a crédito en esta venta (cruzando los créditos del día).
        const creditAmount = credits
          .filter((c) => c.saleId === sale.id)
          .reduce((sum, c) => sum + (c.originalAmount || 0), 0);
        // Importe de depósito de envases generado en esta venta.
        const containerAmount = containerDeposits
          .filter((d) => d.saleId === sale.id)
          .reduce((sum, d) => sum + (d.importAmount || 0), 0);
        // El cliente paga productos + envases; el cambio descuenta ambos.
        const changeAmount = hasReceived
          ? Math.max((sale.amountReceived as number) - sale.total - containerAmount, 0)
          : 0;

        tempContainer.innerHTML = `
          <div style="display:flex; justify-content:space-between; align-items:flex-end; border-bottom:2px solid #000; padding-bottom:10px; margin-bottom:14px;">
            <div>
              <h1 style="margin:0; font-size:20px; font-weight:800;">${escapeHtml(sale.branch || "Sucursal")}</h1>
              <p style="margin:2px 0 0; font-size:11px; letter-spacing:1px; color:#666;">NOTA DE VENTA</p>
            </div>
            <div style="text-align:right; font-size:12px; color:#111;">
              <div><strong>Folio:</strong> ${sale.id}</div>
              <div style="color:#666;">${dateFormat(sale.createdAt)}</div>
            </div>
          </div>

          ${sale.status === "Cancelada" ? cancellationNoticeHtml(sale.cancellation, sale) : ""}

          <div style="display:flex; flex-wrap:wrap; gap:2px 24px; font-size:12px; margin-bottom:14px;">
            <div><strong>Cliente:</strong> ${escapeHtml(sale.clientName || "Cliente General")}</div>
            ${sale.createdBy ? `<div><strong>Cajero:</strong> ${escapeHtml(sale.createdBy)}</div>` : ""}
          </div>

          <table style="width:100%; border-collapse:collapse; margin-bottom:14px;">
            <thead>
              <tr style="background-color:#f3f4f6; border-bottom:1.5px solid #000;">
                <th style="padding:6px 8px; text-align:left; font-size:11px; font-weight:700;">Producto</th>
                <th style="padding:6px 8px; text-align:center; font-size:11px; font-weight:700;">Cant.</th>
                <th style="padding:6px 8px; text-align:right; font-size:11px; font-weight:700;">P. Unit.</th>
                <th style="padding:6px 8px; text-align:right; font-size:11px; font-weight:700;">Subtotal</th>
              </tr>
            </thead>
            <tbody>
              ${sale.details?.map((item) => `
                <tr style="border-bottom:1px solid #e5e7eb;">
                  <td style="padding:5px 8px; font-size:12px;">${escapeHtml(item.productName || "Producto")}</td>
                  <td style="padding:5px 8px; text-align:center; font-size:12px;">${item.quantity}</td>
                  <td style="padding:5px 8px; text-align:right; font-size:12px;">$${item.price.toFixed(2)}</td>
                  <td style="padding:5px 8px; text-align:right; font-size:12px;">$${(item.price * item.quantity).toFixed(2)}</td>
                </tr>
              `).join("") || ""}
            </tbody>
          </table>

          <div style="border-top:2px solid #000; padding-top:10px;">
            <div style="display:flex; justify-content:space-between; font-size:12px; color:#444; margin-bottom:6px;">
              <span>Total de productos</span>
              <span>${totalProducts} (${totalItems} ${totalItems === 1 ? 'artículo' : 'artículos'})</span>
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
              <span style="font-size:15px; font-weight:800;">TOTAL</span>
              <span style="font-size:18px; font-weight:800;">${currency(sale.total)}</span>
            </div>
            ${creditAmount > 0 ? `
            <div style="display:flex; justify-content:space-between; font-size:12px;">
              <span>Pagado</span><span>${currency(Math.max(sale.total - creditAmount, 0))}</span>
            </div>
            <div style="display:flex; justify-content:space-between; font-size:12px; font-weight:700; color:#b45309; margin-bottom:3px;">
              <span>A crédito</span><span>${currency(creditAmount)}</span>
            </div>` : ""}
            ${containerAmount > 0 ? `
            <div style="display:flex; justify-content:space-between; font-size:12px; color:#047857; margin-bottom:3px;">
              <span>🍺 Depósito de envases</span><span>${currency(containerAmount)}</span>
            </div>` : ""}
            <div style="display:flex; justify-content:space-between; font-size:12px; margin-bottom:3px;">
              <span><strong>Método de pago:</strong> ${escapeHtml(sale.paymentMethod || "No especificado")}</span>
              <span><strong>Estado:</strong> ${escapeHtml(sale.status || "Pagado")}</span>
            </div>
            ${hasReceived ? `
            <div style="display:flex; justify-content:space-between; font-size:12px;">
              <span>Recibido</span><span>${currency(sale.amountReceived as number)}</span>
            </div>
            <div style="display:flex; justify-content:space-between; font-size:12px;">
              <span>Cambio</span><span>${currency(changeAmount)}</span>
            </div>` : ""}
            ${sale.paymentReference ? `
            <div style="display:flex; justify-content:space-between; font-size:12px;">
              <span>Ref. comprobante</span><span>${escapeHtml(sale.paymentReference)}</span>
            </div>` : ""}
          </div>

          <div style="margin-top:18px; text-align:center; padding-top:10px; border-top:1px solid #e5e7eb;">
            <p style="margin:2px 0; font-size:12px; color:#444;">¡Gracias por su compra!</p>
            ${sale.createdBy ? `<p style="margin:2px 0; font-size:11px; color:#666;">Te atendió: ${escapeHtml(sale.createdBy)}</p>` : ""}
            <p style="margin:2px 0; font-size:11px; color:#666;">Vuelva pronto</p>
          </div>
        `;

        // Esperar a que el contenido se renderice completamente
        // Aumentar el tiempo si hay muchos productos
        const waitTime = sale.details && sale.details.length > 20 ? 1000 : 500;
        setTimeout(async () => {
          try {
            const canvas = await html2canvas(tempContainer, {
              scale: 2,
              useCORS: true,
              logging: false,
              backgroundColor: "#ffffff",
              allowTaint: true,
              height: tempContainer.scrollHeight, // Capturar toda la altura del contenido
              windowWidth: tempContainer.scrollWidth, // Capturar todo el ancho
            });

            document.body.removeChild(tempContainer);

            const imgData = canvas.toDataURL("image/png");
            const pdf = new jsPDF({
              orientation: "portrait",
              unit: "mm",
              format: "letter", // Tamaño carta (216 x 279 mm)
            });

            const pageWidth = pdf.internal.pageSize.getWidth();
            const pageHeight = pdf.internal.pageSize.getHeight();
            const imgWidth = pageWidth;
            const imgHeight = (canvas.height * imgWidth) / canvas.width;
            
            // Si la imagen es más alta que una página, dividirla en múltiples páginas
            if (imgHeight > pageHeight) {
              let heightLeft = imgHeight;
              let position = 0;
              
              // Agregar primera página (mostrar desde el inicio)
              pdf.addImage(imgData, "PNG", 0, position, imgWidth, imgHeight);
              heightLeft -= pageHeight;
              
              // Agregar páginas adicionales si es necesario
              while (heightLeft > 0) {
                position -= pageHeight; // Mover la posición hacia arriba para mostrar la siguiente parte
                pdf.addPage();
                pdf.addImage(imgData, "PNG", 0, position, imgWidth, imgHeight);
                heightLeft -= pageHeight;
              }
            } else {
              // Si cabe en una página, agregarlo normalmente
              pdf.addImage(imgData, "PNG", 0, 0, imgWidth, imgHeight);
            }

            // Agregar marca de agua "PAGADO" en todas las páginas
            const totalPages = pdf.internal.pages.length - 1;
            for (let i = 1; i <= totalPages; i++) {
              pdf.setPage(i);
              
              // Crear marca de agua "PAGADO" usando texto con opacidad
              // Usar un canvas temporal para crear la marca de agua como imagen
              const watermarkCanvas = document.createElement("canvas");
              watermarkCanvas.width = 400;
              watermarkCanvas.height = 100;
              const ctx = watermarkCanvas.getContext("2d");
              
              if (ctx) {
                // Configurar el contexto para texto rotado
                ctx.save();
                ctx.translate(200, 50);
                ctx.rotate(-Math.PI / 4); // Rotar 45 grados
                ctx.globalAlpha = 0.15; // Opacidad
                const isCancelledSale = sale.status === "Cancelada";
                ctx.fillStyle = isCancelledSale ? "#dc2626" : "#c8c8c8"; // Rojo si está cancelada, gris si no
                ctx.font = isCancelledSale ? "bold 50px Arial" : "bold 60px Arial";
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";
                ctx.fillText(isCancelledSale ? "CANCELADA" : "PAGADO", 0, 0);
                ctx.restore();
                
                // Convertir canvas a imagen y agregar al PDF
                const watermarkData = watermarkCanvas.toDataURL("image/png");
                const watermarkWidth = pageWidth * 0.8;
                const watermarkHeight = (watermarkCanvas.height * watermarkWidth) / watermarkCanvas.width;
                const watermarkX = (pageWidth - watermarkWidth) / 2;
                const watermarkY = (pageHeight - watermarkHeight) / 2;
                
                pdf.addImage(watermarkData, "PNG", watermarkX, watermarkY, watermarkWidth, watermarkHeight);
              }
            }

            resolve(pdf.output("blob"));
          } catch (error) {
            if (document.body.contains(tempContainer)) {
              document.body.removeChild(tempContainer);
            }
            reject(error);
          }
        }, waitTime); // Esperar para que se renderice completamente (más tiempo si hay muchos productos)
      } catch (error) {
        reject(error);
      }
    });
  };

  const handlePrint = async() => {
    if(selectedSale) { 
      try {
        const pdfBlob = await generateInvoicePDF(selectedSale);
        const url = URL.createObjectURL(pdfBlob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `ticket-${selectedSale.id}.pdf`;
        link.click();
        URL.revokeObjectURL(url);
      } catch (error) {
        console.error("Error al generar PDF:", error);
        Swal.fire({
          icon: "error",
          title: "Error",
          text: "No se pudo generar el PDF",
        });
      }
    }
  };
  
  // Función para abrir WhatsApp Web en nueva ventana
  const handleSendWhatsApp = async () => {
    if (!selectedSale) return;

    const { value: phoneNumber } = await Swal.fire({
      title: "Enviar Ticket por WhatsApp",
      html: `
        <input 
          id="swal-phone" 
          class="swal2-input" 
          type="tel" 
          placeholder="521234567890 (con código de país)"
          required
        >
        <small style="display: block; margin-top: 10px; color: #666;">
          Ejemplo: 521234567890 (52 para México + número sin espacios)
        </small>
      `,
      focusConfirm: false,
      showCancelButton: true,
      confirmButtonText: "Abrir WhatsApp",
      cancelButtonText: "Cancelar",
      confirmButtonColor: "#25D366",
      preConfirm: () => {
        const phoneInput = document.getElementById("swal-phone") as HTMLInputElement;
        const phone = phoneInput?.value?.replace(/\s/g, ""); // Eliminar espacios
        if (!phone) {
          Swal.showValidationMessage("Por favor ingresa un número de teléfono");
          return false;
        }
        // Validar que sea numérico
        if (!/^\d+$/.test(phone)) {
          Swal.showValidationMessage("El número debe contener solo dígitos");
          return false;
        }
        return phone;
      },
    });

    if (phoneNumber) {
      try {
        // Generar PDF primero
        const pdfBlob = await generateInvoicePDF(selectedSale);
        const pdfUrl = URL.createObjectURL(pdfBlob);
        
        // Descargar el PDF para que el usuario lo pueda compartir
        const link = document.createElement("a");
        link.href = pdfUrl;
        link.download = `ticket-${selectedSale.id}.pdf`;
        link.click();
        
        // Crear mensaje para WhatsApp
        const message = encodeURIComponent(
          `*Ticket de Venta*\n\n` +
          `Folio: ${selectedSale.id}\n` +
          `Total: ${selectedSale.total.toLocaleString("es-MX", { style: "currency", currency: "MXN" })}\n` +
          `Fecha: ${new Date(selectedSale.createdAt).toLocaleDateString("es-MX")}\n\n` +
          `El PDF del ticket se ha descargado. Por favor compártelo aquí.`
        );
        
        // Abrir WhatsApp Web en nueva ventana
        const whatsappUrl = `https://web.whatsapp.com/send?phone=${phoneNumber}&text=${message}`;
        const whatsappWindow = window.open(
          whatsappUrl,
          "_blank",
          "width=1200,height=800,scrollbars=yes,resizable=yes"
        );
        
        if (whatsappWindow) {
          Swal.fire({
            icon: "success",
            title: "WhatsApp Web Abierto",
            html: `
              <p>Se ha abierto WhatsApp Web en una nueva ventana.</p>
              <p style="margin-top: 10px;"><strong>El PDF se ha descargado automáticamente.</strong></p>
              <p style="margin-top: 10px; color: #666; font-size: 0.9rem;">
                Por favor comparte el PDF desde WhatsApp Web.
              </p>
            `,
            timer: 5000,
            showConfirmButton: true,
          });
        } else {
          // Si el popup fue bloqueado, mostrar instrucciones
          Swal.fire({
            icon: "warning",
            title: "Popup Bloqueado",
            html: `
              <p>Tu navegador bloqueó la ventana de WhatsApp Web.</p>
              <p style="margin-top: 10px;">Por favor:</p>
              <ol style="text-align: left; margin-top: 10px;">
                <li>Permite popups para este sitio</li>
                <li>O copia este enlace y ábrelo manualmente:</li>
              </ol>
              <input 
                type="text" 
                id="whatsapp-link" 
                value="${whatsappUrl}" 
                readonly 
                style="width: 100%; padding: 8px; margin-top: 10px; border: 1px solid #ddd; border-radius: 4px; font-size: 0.85rem;"
                onclick="this.select()"
              />
            `,
            confirmButtonText: "Entendido",
          });
        }
        
        // Limpiar URL después de un tiempo
        setTimeout(() => URL.revokeObjectURL(pdfUrl), 10000);
      } catch (error) {
        console.error("Error al generar PDF:", error);
        Swal.fire({
          icon: "error",
          title: "Error",
          text: `No se pudo generar el PDF: ${error instanceof Error ? error.message : "Error desconocido"}`,
        });
      }
    }
  };
 
  return (
    <>
      <button className="btn touch-btn today-sales" onClick={openModal}>
        📅 Ventas del día
      </button>

      {isOpen && (
        <div className="modal-overlay">
          <div className="modal-container-day-sales">
            <h2 className="modal-title">Resumen de Ventas del Día</h2>
            <div className="modal-content-day-sales">
              {/* Left column - Summary totals */}
              <div className="summary-column">
                <div className="summary-totals">
                  <div className="summary-item efectivo">
                    <span className="summary-icon">💵</span>
                    <span className="summary-label">Efectivo:</span>
                    <span className="summary-amount">
                      {resumen.totalEfectivo.toLocaleString("es-MX", {
                        style: "currency",
                        currency: "MXN",
                      })}
                    </span>
                  </div>
                  <div className="summary-item tarjeta">
                    <span className="summary-icon">💳</span>
                    <span className="summary-label">Tarjeta:</span>
                    <span className="summary-amount">
                      {resumen.totalTarjeta.toLocaleString("es-MX", {
                        style: "currency",
                        currency: "MXN",
                      })}
                    </span>
                  </div>
                  {resumen.totalTransferencia > 0 && (
                    <div className="summary-item transferencia">
                      <span className="summary-icon">🏦</span>
                      <span className="summary-label">Transferencia:</span>
                      <span className="summary-amount">
                        {resumen.totalTransferencia.toLocaleString("es-MX", {
                          style: "currency",
                          currency: "MXN",
                        })}
                      </span>
                    </div>
                  )}
                  {resumen.totalMonedero > 0 && (
                    <div className="summary-item monedero">
                      <span className="summary-icon">👛</span>
                      <span className="summary-label">Monedero:</span>
                      <span className="summary-amount">
                        {resumen.totalMonedero.toLocaleString("es-MX", {
                          style: "currency",
                          currency: "MXN",
                        })}
                      </span>
                    </div>
                  )}
                  <div className="summary-item regalo">
                    <span className="summary-label">Regalo:</span>
                    <span className="summary-amount">
                      {resumen.totalRegalo.toLocaleString("es-MX", {
                        style: "currency",
                        currency: "MXN",
                      })}
                    </span>
                  </div>
                  {resumen.totalOtros > 0 && (
                    <div className="summary-item otros">
                      <span className="summary-icon">📋</span>
                      <span className="summary-label">Otros:</span>
                      <span className="summary-amount">
                        {resumen.totalOtros.toLocaleString("es-MX", {
                          style: "currency",
                          currency: "MXN",
                        })}
                      </span>
                    </div>
                  )}
                  <div className="summary-item total">
                    <span className="summary-label">Total General:</span>
                    <span className="summary-amount total-amount">
                      {resumen.totalGeneral.toLocaleString("es-MX", {
                        style: "currency",
                        currency: "MXN",
                      })}
                    </span>
                  </div>
                </div>
                
                {/* Resumen de Créditos y Abonos */}
                {(resumenCreditos.creditsCount > 0 || resumenCreditos.paymentsCount > 0) && (
                  <div className="summary-totals credits-section">
                    <div className="summary-item credit-generated">
                      <span className="summary-icon">💳</span>
                      <span className="summary-label">Créditos Generados:</span>
                      <span className="summary-amount" style={{ color: "#dc2626" }}>
                        {resumenCreditos.creditsCount} - {resumenCreditos.totalCreditsGenerated.toLocaleString("es-MX", {
                          style: "currency",
                          currency: "MXN",
                        })}
                      </span>
                    </div>
                    {resumenCreditos.paymentsCount > 0 && (
                      <>
                        {resumenCreditos.totalPaymentsCash > 0 && (
                          <div className="summary-item credit-payment-cash">
                            <span className="summary-icon">💵</span>
                            <span className="summary-label">Abonos Efectivo:</span>
                            <span className="summary-amount" style={{ color: "#059669" }}>
                              +{resumenCreditos.totalPaymentsCash.toLocaleString("es-MX", {
                                style: "currency",
                                currency: "MXN",
                              })}
                            </span>
                          </div>
                        )}
                        {resumenCreditos.totalPaymentsCard > 0 && (
                          <div className="summary-item credit-payment-card">
                            <span className="summary-icon">💳</span>
                            <span className="summary-label">Abonos Tarjeta:</span>
                            <span className="summary-amount" style={{ color: "#3b82f6" }}>
                              {resumenCreditos.totalPaymentsCard.toLocaleString("es-MX", {
                                style: "currency",
                                currency: "MXN",
                              })}
                            </span>
                          </div>
                        )}
                        {resumenCreditos.totalPaymentsOther > 0 && (
                          <div className="summary-item credit-payment-other">
                            <span className="summary-icon">📋</span>
                            <span className="summary-label">Abonos Otros:</span>
                            <span className="summary-amount">
                              {resumenCreditos.totalPaymentsOther.toLocaleString("es-MX", {
                                style: "currency",
                                currency: "MXN",
                              })}
                            </span>
                          </div>
                        )}
                        <div className="summary-item credit-payment-total">
                          <span className="summary-icon">📊</span>
                          <span className="summary-label">Total Abonos:</span>
                          <span className="summary-amount" style={{ fontWeight: "600" }}>
                            {resumenCreditos.paymentsCount} - {(resumenCreditos.totalPaymentsCash + resumenCreditos.totalPaymentsCard + resumenCreditos.totalPaymentsOther).toLocaleString("es-MX", {
                              style: "currency",
                              currency: "MXN",
                            })}
                          </span>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* Resumen de Movimientos de Efectivo*/}
                {resumenMovimientos.movementsCount > 0 && (
                  <div className="summary-totals movements-section">
                    <div className="summary-item movement-entrada">
                      <span className="summary-icon">💰</span>
                      <span className="summary-label">Entradas Efectivo:</span>
                      <span className="summary-amount" style={{ color: "#059669" }}>
                        +{resumenMovimientos.totalEntradas.toLocaleString("es-MX", {
                          style: "currency",
                          currency: "MXN",
                        })}
                      </span>
                    </div>
                    <div className="summary-item movement-salida">
                      <span className="summary-icon">💸</span>
                      <span className="summary-label">Salidas Efectivo:</span>
                      <span className="summary-amount" style={{ color: "#dc2626" }}>
                        -{resumenMovimientos.totalSalidas.toLocaleString("es-MX", {
                          style: "currency",
                          currency: "MXN",
                        })}
                      </span>
                    </div>
                    {/*<div className="summary-item movement-neto">
                      <span className="summary-icon">📊</span>
                      <span className="summary-label">Neto Movimientos:</span>
                      <span className="summary-amount" style={{ 
                        color: resumenMovimientos.neto >= 0 ? "#059669" : "#dc2626",
                        fontWeight: "600"
                      }}>
                        {resumenMovimientos.neto >= 0 ? "+" : ""}{resumenMovimientos.neto.toLocaleString("es-MX", {
                          style: "currency",
                          currency: "MXN",
                        })}
                      </span>
                    </div>*/}
                  </div>
                )}
              </div>
              
              {/* Right column - Sales list and details */}
              <div className="sales-details-column">
                {/* Left sub-column - Sales list */}
                <div className="sales-list">
                  <div className="date-filter-section">
                    <label className="datepicker-label">Del día:</label>
                    <DatePicker
                      selected={dateToday}
                      onChange={(date)=> setDateToday(date || new Date())}
                      locale="es"
                      dateFormat="yyyy-MM-dd"
                      className="datepicker-input"
                      />
                    <label className="datepicker-label" style={{ marginTop: '0.5rem' }}>🏪 Caja:</label>
                    <select
                      value={selectedCashRegister}
                      onChange={(e) => setSelectedCashRegister(e.target.value)}
                      className="datepicker-input"
                      style={{ marginTop: '0.25rem' }}
                    >
                      <option value="all">Todas las cajas</option>
                      {availableCashRegisters.map((cashRegister) => (
                        <option key={cashRegister} value={cashRegister}>
                          {cashRegister}
                        </option>
                      ))}
                    </select>
                    <div className="folio-count">
                      <span className="folio-label">Total de folios:</span>
                      <span className="folio-number">{sales.length}</span>
                    </div>
                  </div>
                  { sales.length > 0 ? (
                    <div className="table-container">
                      <table className="sales-table">
                        <thead>
                          <tr>
                            <th>Folio</th>
                            <th>Total</th>
                            <th>Método</th>
                            <th>Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {sales.map((sale) => (
                            <tr
                              key={sale.id}
                              className={selectedSale?.id === sale.id ? "selected" : ""}
                              onClick={() => setSelectedSale(sale)}
                            >
                              <td className="folio-cell">
                                <span className="folio-id">{sale.id}</span>
                                {saleIdsConCredito.has(sale.id) && (
                                  <span className="sale-tag sale-tag--credit" title="Esta venta generó un crédito">
                                    💳 Crédito
                                  </span>
                                )}
                                {saleIdsConEnvase.has(sale.id) && (
                                  <span className="sale-tag sale-tag--container" title="Esta venta generó depósito de envases">
                                    🍺 Envase
                                  </span>
                                )}
                              </td>
                              <td className="total-cell">
                                {sale.total.toLocaleString("es-MX", {
                                  style: "currency",
                                  currency: "MXN",
                                })}
                              </td>
                              <td className="method-cell">
                                <span className={`method-badge ${getMethodClass(sale.paymentMethod)}`}>
                                  {getMethodIcon(sale.paymentMethod)} {getMethodLabel(sale.paymentMethod)}
                                </span>
                              </td>
                              <td className="status-cell">
                                <span className={`status-badge ${sale.status?.toLowerCase() === 'pagado' ? 'pagado' : 'pendiente'}`}>
                                  {sale.status}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="no-sales-message">
                      <p className="no-selection">No se encontraron ventas en la fecha seleccionada</p>
                    </div>
                  )}
                </div>
                
                {/* Right sub-column - Sale details */}
                <div className="sale-details-wrapper">
                  {selectedSale!==null ? 
                    <div className="sale-details">
                      <Ticket
                        sale={selectedSale}
                        creditAmount={credits
                          .filter((c) => c.saleId === selectedSale.id)
                          .reduce((sum, c) => sum + (c.originalAmount || 0), 0)}
                        containerAmount={containerDeposits
                          .filter((d) => d.saleId === selectedSale.id)
                          .reduce((sum, d) => sum + (d.importAmount || 0), 0)}
                      />
                    </div>  
                    : (
                      <div className="no-selection-container">
                        <p className="no-selection">Selecciona una venta</p>
                      </div>
                    )
                  }
                </div>
              </div>
            </div>

            {/* Footer buttons */}
            <div className="modal-footer">
              <button className="btn touch-btn close-btn-day-sales" onClick={closeModal}>
                ↩️ Regresar
              </button>
             
              <div className="footer-actions-group">
                {/*<button
                  className="btn touch-btn email-btn"
                  onClick={handleSendEmail}
                  disabled={!selectedSale}
                  title="Enviar por correo electrónico"
                >
                  📧 Enviar por Email
                </button>*/}
                <button
                  className="btn touch-btn whatsapp-btn"
                  onClick={handleSendWhatsApp}
                  disabled={!selectedSale}
                  title="Enviar por WhatsApp"
                >
                  💬 Enviar por WhatsApp
                </button>
                <button
                  className="btn touch-btn print-btn"
                  onClick={handlePrint}
                  disabled={!selectedSale}
                  title="Descargar PDF"
                >
                  🖨 Descargar PDF
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
} 