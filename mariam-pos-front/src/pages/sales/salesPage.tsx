import React, { useState, useEffect, useRef, useCallback } from "react";
import ContainersSummaryModal, {
  type ContainerSummaryDetail,
  type AdjustedContainersInfo,
} from "./ContainersSummaryModal";
import Header from "../../components/Header";
import "../../styles/pages/sales.css";
import PaymentModal from "./PaymentModal";
import { GranelModal } from "./GranelModal";
import type {
  Product,
  Sale,
  SaleDetail,
  ConfirmPaymentData,
  Client,
} from "../../types";
import { getProductsFilters } from "../../api/products";
import { createSale } from "../../api/sales";
import { createCredit, getClientCreditSummary } from "../../api/credits";
import { createInventoryMovement, getProductInventory } from "../../api/inventory";
import { getActiveShift, getAllOpenShifts } from "../../api/cashRegister";
import type { CashRegisterShift } from "../../types";
import Footer from "./Footer";
import { useOnlineStoreConfig } from "../../hooks/useOnlineStoreConfig";
import { useCartListScroll } from "../../hooks/useCartListScroll";

import Swal from "sweetalert2";
import { ProductComunModal } from "./ProductComunModal";
import { PresentationModal } from "./PresentationModal";
import { TieredQuantityModal, resolveTierUnitPrice } from "./TieredQuantityModal";
import { OpenPriceModal } from "./OpenPriceModal";
import { isOpenPrice, buildOpenPriceCartLine, tryUpdateQuantity, toPendingDetail, fromPendingDetail, buildSaleDetail } from "../../utils/openPrice";
import PriceCheckModal from "./PriceCheckModal";
import PromotionsModal from "./PromotionsModal";
import SavePendingModal from "./SavePendingModal";
import CategoryProductModal from "./CategoryProductModal";
import OpenPriceProductsModal from "./OpenPriceProductsModal";
import FrequentProductsCarousel from "./FrequentProductsCarousel";
import {
  PAYMENT_METHOD_TRANSFER,
  PAYMENT_METHOD_WALLET,
  buildMixedPaymentMethod,
  buildMixedReference,
} from "../../utils/paymentMethods";
import QuickAddCalculator from "./QuickAddCalculator";
import ShiftModal from "./ShiftModal";
import CashMovementModal from "./CashMovementModal";
import ClientSelectionModal from "./ClientSelectionModal";
import CreditPaymentModal from "../client/CreditPaymentModal";
import CreditSelectionModal from "../client/CreditSelectionModal";
import { getClientCredits } from "../../api/credits";
import { useCashier } from "../../contexts/CashierContext";
import type { ClientCredit } from "../../types";
import type { ProductPresentation } from "../../types";
import { createPendingSale, type PendingSale } from "../../api/pendingSales";
import PendingSalesModal from "./PendingSalesModal";
import OnlineSalesModal from "./OnlineSalesModal";
import type { StoreOrder } from "../../api/onlineStoreOrders";
import { reverseWalletCharge } from "../../api/wallet";
import { linkOnlineClient } from "../../api/clients";
import { playAddProductSound } from "../../utils/sound";
import { getContainers, type Container } from "../../api/containers";
import { createCashMovement } from "../../api/cashRegister";
import { createClientContainerDeposit } from "../../api/clientContainerDeposits";

interface SalesPageProps {
  onBack: () => void;
}

interface ItemCart extends Product {
  quantity: number;
  selectedPresentation?: ProductPresentation; // Presentación seleccionada si aplica
  presentationQuantity?: number; // Cantidad de presentaciones (ej: 2 conos)
  folioBlockId?: number; // Id del folio (PendingSale) al que pertenece la línea; marca las líneas del Bloque_Folio inmutable
  folioCode?: string; // Código del folio de origen
  folioCashRegister?: string; // Caja_Origen del folio
}

/**
 * Quita del carrito todas las líneas pertenecientes a un Bloque_Folio dado,
 * conservando intactos los Productos_Extra (líneas sin `folioBlockId`) en su
 * mismo orden relativo. Función pura: no muta el carrito recibido (Req 3.5).
 *
 * @param cart Carrito de origen.
 * @param folioId Id del folio cuyas líneas se desean quitar.
 * @returns Nuevo arreglo con las líneas extra; sin ninguna línea del folio.
 */
export const removeFolioBlockLines = (
  cart: ItemCart[],
  folioId: number
): ItemCart[] => cart.filter((item) => item.folioBlockId !== folioId);

/**
 * Calcula el detalle a entregar por la Caja_Auxiliar: las líneas propias del
 * Folio (las que tienen `folioBlockId === folioId`), excluyendo cualquier
 * Producto_Extra (líneas sin `folioBlockId`). Función pura (Req 6.1, 6.2).
 *
 * @param cart Carrito que puede mezclar líneas del Bloque_Folio y extras.
 * @param folioId Id del folio cargado.
 * @returns Las líneas del carrito que pertenecen al folio indicado.
 */
export const getFolioDeliveryDetail = (
  cart: ItemCart[],
  folioId: number
): ItemCart[] => cart.filter((item) => item.folioBlockId === folioId);

const salesPage: React.FC<SalesPageProps> = ({ onBack }) => {
  const { selectedCashier } = useCashier();
  const { isOnlineStoreVisible } = useOnlineStoreConfig();
  const [search, setSearch] = useState("");
  const inputRef = useRef<HTMLInputElement>(null); // 👈 search al input

  const [branch, _setBranch] = useState(localStorage.getItem('sucursal') || 'Procesar Venta');
  const [cashRegister, _setCashRegister] = useState(localStorage.getItem('caja') || 'Caja 1');
  const [client, setClient] = useState("Publico en General");
  const [selectedClient, setSelectedClient] = useState<Client | null>(null); // Cliente seleccionado completo
  const [clientPendingCredit, setClientPendingCredit] = useState<number>(0); // Crédito pendiente del cliente
  const [clientPendingCredits, setClientPendingCredits] = useState<ClientCredit[]>([]); // Lista de créditos pendientes
  const [selectedCredit, setSelectedCredit] = useState<ClientCredit | null>(null);
  const [showCreditPaymentModal, setShowCreditPaymentModal] = useState(false);
  const [creditSelectionList, setCreditSelectionList] = useState<ClientCredit[]>([]);

  const [cart, setCart] = useState<ItemCart[]>(() => {
    // Leer el carrito guardado si existe
    const savedCart = localStorage.getItem("cart");
    return savedCart ? JSON.parse(savedCart) : [];
  });
  // Lista del carrito: desplaza hasta el producto recién agregado (o al que se
  // le sumó cantidad), lo resalta e indica cuántos quedan ocultos arriba/abajo.
  const {
    containerRef: cartScrollRef,
    highlightIndex: cartHighlightIndex,
    hiddenAbove: cartHiddenAbove,
    hiddenBelow: cartHiddenBelow,
    scrollToTop: scrollCartToTop,
    scrollToBottom: scrollCartToBottom,
  } = useCartListScroll(cart);
  // Folio/pedido actualmente cargado en el carrito como bloque inmutable.
  // null cuando no hay ninguno cargado.
  // - source "PENDING_SALE": folio de caja (PendingSale local) → marca PAID al cobrar.
  // - source "ONLINE": pedido de la tienda online → venta con origin=ONLINE, sin
  //   descontar inventario local (la tienda online ya lo gestionó).
  const [loadedFolio, setLoadedFolio] = useState<{
    source: "PENDING_SALE" | "ONLINE";
    pendingSaleId: number; // id del folio local o id del pedido online (reusa folioBlockId)
    code: string;
    cashRegister?: string;
    onlineOrderId?: number;
  } | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [showModal, setShowModal] = useState(false);
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [showOpenPriceModal, setShowOpenPriceModal] = useState(false);
  const [showCalculator, setShowCalculator] = useState(false);
  const [showShiftModal, setShowShiftModal] = useState(false);
  const [showCashMovementModal, setShowCashMovementModal] = useState(false);
  const [showClientModal, setShowClientModal] = useState(false);
  const [showPendingSalesModal, setShowPendingSalesModal] = useState(false);
  const [showOnlineSalesModal, setShowOnlineSalesModal] = useState(false);
  const [showPriceCheckModal, setShowPriceCheckModal] = useState(false); // 🔎 Verificador de precios
  const [showPromotionsModal, setShowPromotionsModal] = useState(false); // 🎁 Promociones
  const [showSavePendingModal, setShowSavePendingModal] = useState(false); // 🕓 Guardar venta pendiente
  const [activeShift, setActiveShift] = useState<CashRegisterShift | null>(null);
  // Cantidad de turnos abiertos en esta caja (>1 = anomalía: se avisa en la barra).
  const [openShiftsCount, setOpenShiftsCount] = useState(0);
  const [productCounter, setProductCounter] = useState(1);
  const [containersDepositInfo, setContainersDepositInfo] = useState<{
    total: number;
    count: number;
    details: Array<{ name: string; quantity: number; amount: number }>;
  } | null>(null);

  // Modal "Resumen de Envases" (reemplaza el SweetAlert largo). Se resuelve
  // mediante una promesa guardada en un ref cuando el cajero confirma/cancela.
  const [containersSummary, setContainersSummary] = useState<{
    clientName: string;
    details: ContainerSummaryDetail[];
  } | null>(null);
  const containersSummaryResolver = useRef<
    ((info: AdjustedContainersInfo | null) => void) | null
  >(null);
  // Bandera: el cajero eligió "dejar importe" de envases pero no había cliente.
  // Al seleccionar uno, se reanuda el checkout automáticamente.
  const pendingContainerCheckout = useRef(false);

  // Nuevo Agrega estos estados y funciones dentro de tu componente
  const [activeIndex, setActiveIndex] = useState(-1);
  // Lista de una columna: arriba/abajo se mueve de a 1 fila.
  const cardsPerRow = 1;

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (products.length === 0) return;

      if (e.key === "ArrowDown") {
        setActiveIndex((prev) =>
          Math.min(prev + cardsPerRow, products.length - 1)
        );
        e.preventDefault();
      } else if (e.key === "ArrowUp") {
        setActiveIndex((prev) => Math.max(prev - cardsPerRow, 0));
        e.preventDefault();
      } else if (e.key === "ArrowRight") {
        setActiveIndex((prev) => Math.min(prev + 1, products.length - 1));
        e.preventDefault();
      } else if (e.key === "ArrowLeft") {
        setActiveIndex((prev) => Math.max(prev - 1, 0));
        e.preventDefault();
      } else if (e.key === "Enter") {
        if (activeIndex >= 0 && activeIndex < products.length) {
              handleAdd(products[activeIndex]);
               setActiveIndex(-1);
            }
        e.preventDefault();
      }
    };
 
  // Función para enfocar el input de búsqueda
  const focusSearchInput = useCallback(() => {
    // Usar múltiples intentos para asegurar el focus
    const attemptFocus = (attempts = 0) => {
      if (attempts > 10) return; // Máximo 10 intentos
      
      setTimeout(() => {
        if (inputRef.current) {
          inputRef.current.focus();
          // Verificar que realmente tiene el focus
          if (document.activeElement === inputRef.current) {
            return; // Éxito
          }
          // Si no tiene el focus, intentar de nuevo
          attemptFocus(attempts + 1);
        }
      }, 50 * (attempts + 1));
    };
    
    attemptFocus();
  }, []);

  // Verificar turno activo al cargar y cuando cambian branch/cashRegister
  useEffect(() => {
    checkActiveShift();
    checkOpenShiftsCount();
  }, [branch, cashRegister]);

  // Cuenta los turnos abiertos de esta caja. Solo se consulta al cargar y al
  // cerrar el modal de turno (no tras cada venta: la consulta trae las ventas
  // de cada turno y encarecería el cobro). Si falla, simplemente no avisa.
  const checkOpenShiftsCount = async () => {
    try {
      const open = await getAllOpenShifts(cashRegister, branch);
      setOpenShiftsCount(open.length);
    } catch (error) {
      console.error("Error al contar turnos abiertos:", error);
      setOpenShiftsCount(0);
    }
  };

  const checkActiveShift = async () => {
    try {
      const shift = await getActiveShift(branch, cashRegister);
      setActiveShift(shift);
    } catch (error) {
      console.error("Error al verificar turno activo:", error);
      setActiveShift(null);
    }
  };

  // Función para verificar envases en el carrito
  const checkContainersInCart = async (): Promise<Container[]> => {
    try {
      // Usar forSales=true para obtener solo envases activos (status != 0 o null)
      const allContainers = await getContainers({ forSales: true });
      const containersInCart: Container[] = [];

      for (const item of cart) {
        // Buscar envases por producto
        if (item.id) {
          const productContainers = allContainers.filter(
            (container) => container.productId === item.id && !container.presentationId
          );
          containersInCart.push(...productContainers);
        }

        // Buscar envases por presentación
        if (item.selectedPresentation?.id) {
          const presentationContainers = allContainers.filter(
            (container) => container.presentationId === item.selectedPresentation?.id
          );
          containersInCart.push(...presentationContainers);
        }
      }

      // Eliminar duplicados
      const uniqueContainers = containersInCart.filter(
        (container, index, self) =>
          index === self.findIndex((c) => c.id === container.id)
      );

      return uniqueContainers;
    } catch (error) {
      console.error("Error al verificar envases:", error);
      return [];
    }
  };

  // Función para calcular total de envases
  const calculateContainersTotal = (containers: Container[]): { total: number; count: number; details: Array<{ name: string; quantity: number; amount: number }> } => {
    let total = 0;
    let count = 0;
    const details: Array<{ name: string; quantity: number; amount: number }> = [];

    for (const item of cart) {
      // Cantidad de ENVASES FÍSICOS del item.
      // Con presentación (ej: 1 Paquete de 12), los envases físicos son
      // presentationQuantity × unidades que contiene la presentación = 1 × 12 = 12.
      // Sin presentación, es la cantidad simple del item.
      const itemQuantity = item.selectedPresentation
        ? (item.presentationQuantity || 1) * (item.selectedPresentation.quantity || 1)
        : (item.quantity || 1);
      
      for (const container of containers) {
        // Verificar si el envase corresponde a este item
        const matchesProduct = container.productId === item.id && !container.presentationId;
        const matchesPresentation = container.presentationId === item.selectedPresentation?.id;

        if (matchesProduct || matchesPresentation) {
          const containerAmount = container.importAmount * itemQuantity;
          total += containerAmount;
          count += itemQuantity;
          
          // Buscar si ya existe este envase en los detalles
          const existingDetail = details.find(d => d.name === container.name);
          if (existingDetail) {
            existingDetail.quantity += itemQuantity;
            existingDetail.amount += containerAmount;
          } else {
            details.push({
              name: container.name,
              quantity: itemQuantity,
              amount: containerAmount,
            });
          }
        }
      }
    }

    return { total, count, details };
  };

  // Procesa el flujo "dejar importe de envases": muestra el resumen compacto,
  // y si el cajero confirma, guarda la info y abre el modal de cobro.
  // Recibe el nombre del cliente EXPLÍCITO para no depender del estado async
  // (clave para reanudar tras elegir cliente en el selector).
  const processContainerDeposit = async (
    clientName: string,
    containers: Container[]
  ) => {
    const containersInfo = calculateContainersTotal(containers);

    const adjustedContainersInfo = await new Promise<AdjustedContainersInfo | null>(
      (resolve) => {
        containersSummaryResolver.current = resolve;
        setContainersSummary({ clientName, details: containersInfo.details });
      }
    );

    setContainersSummary(null);
    containersSummaryResolver.current = null;

    if (!adjustedContainersInfo || adjustedContainersInfo.total <= 0) {
      setContainersDepositInfo(null);
      return;
    }

    setContainersDepositInfo(adjustedContainersInfo);
    // Abrir el modal de cobro (el importe se agrega al total allí).
    setShowModal(true);
  };

  // Función para manejar el checkout con validación de envases
  const handleCheckoutWithContainers = useCallback(async () => {
    if (cart.length < 1) return;

    // Validar que haya turno activo antes de permitir venta
    if (!activeShift) {
      Swal.fire({
        icon: "warning",
        title: "Turno no activo",
        text: "Debe abrir un turno de caja antes de realizar ventas",
        confirmButtonText: "Abrir Turno",
        showCancelButton: true,
        cancelButtonText: "Cancelar",
      }).then((result) => {
        if (result.isConfirmed) {
          setShowShiftModal(true);
        }
      });
      return;
    }

    // Verificar si hay envases en el carrito
    const containers = await checkContainersInCart();

    if (containers.length > 0) {
      // Hay envases, preguntar al cliente
      const result = await Swal.fire({
        icon: "question",
        title: "🍺 Envases Retornables",
        html: `
          <p style="font-weight: 600; color: #1f2937; font-size: 1.1rem; margin: 1rem 0;">¿El cliente trajo los envases?</p>
        `,
        showCancelButton: true,
        confirmButtonText: "✅ Sí, trajo envases",
        cancelButtonText: "💰 No, dejar importe",
        confirmButtonColor: "#059669",
        cancelButtonColor: "#667eea",
        reverseButtons: true,
      });

      if (result.isConfirmed) {
        // Trajo envases - flujo normal, limpiar información de depósitos
        setContainersDepositInfo(null);
        setShowModal(true);
      } else {
        // Va a dejar importe
        // Si no hay cliente válido, abrir el selector automáticamente y reanudar
        // el flujo de importe cuando se elija uno (sin salir ni repetir pasos).
        if (!selectedClient || client === "Publico en General") {
          pendingContainerCheckout.current = true;
          setShowClientModal(true);
          return;
        }

        await processContainerDeposit(client, containers);
      }
    } else {
      // No hay envases - flujo normal
      setShowModal(true);
    }
  }, [cart, activeShift, selectedClient, client]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "F2") {
        e.preventDefault();
        console.log('cart', cart)
        if (cart.length >= 1) {
          handleCheckoutWithContainers();
        }
      } else if (e.key === "F3") {
        e.preventDefault();
        setShowOpenPriceModal(true);
      } else if (e.key === "F4") {
        e.preventDefault();
        setShowShiftModal(true);
      } else if (e.key === "F6") {
        e.preventDefault();
        setShowPriceCheckModal(true);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [cart, activeShift, handleCheckoutWithContainers]);

  // Cada vez que cambie el carrito, lo guardamos
  useEffect(() => {
    localStorage.setItem("cart", JSON.stringify(cart));
    setSearch("");
    inputRef.current?.focus();
    
    // Si el carrito está vacío, reiniciar el contador de productos no registrados
    if (cart.length === 0) {
      setProductCounter(1);
    }
  }, [cart]);

  useEffect(() => {
    if(search.length > 2) {
       const handler = setTimeout(() => {
        fetchProducts();
        setActiveIndex(0);
      }, 300); // 🕒 Espera 300 ms después del último cambio

      // Limpiar el timeout si `search` cambia antes de que pasen los 300 ms
      return () => clearTimeout(handler);
    } else if (search.length===0) {
       setProducts([])
    }
  }, [search]);

  const fetchProducts = async () => {
    try {
      // Pasar forSales=true para excluir productos inactivos en ventas
      const data = await getProductsFilters(search, true);
      if(data.length === 1) {
        const getProduct = data[0];
        if (getProduct.code === search) {
           handleAdd(getProduct);
           setProducts([]);
         } else {
           setProducts(data);
         }
      } else {
           setProducts(data);
         }
    } catch (err) {
      console.error(err);
    } finally {
      console.log("Finally");
    }
  };

  // ¿El producto tiene promoción vigente? (isPromo, promoPrice válido y sin vencer)
  const isPromoActive = (product: Product): boolean => {
    if (!product.isPromo || !product.promoPrice || product.promoPrice <= 0) return false;
    if (product.promoEndsAt) {
      const ends = new Date(product.promoEndsAt);
      if (!isNaN(ends.getTime()) && ends.getTime() < Date.now()) return false;
    }
    return true;
  };

  const handleAdd = async(product: Product) => {
    let quantity = 1;
    let addCart = true;
    let selectedPresentation: ProductPresentation | undefined;
    let presentationQuantity = 1;

    // 💲 Producto de Precio Abierto: pedir el precio en un modal y agregar una
    // línea independiente (qty 1). Debe evaluarse ANTES de tiered/presentaciones/granel.
    if (isOpenPrice(product)) {
      const result = await OpenPriceModal(product);
      if (!result) {
        // Cancelado: no se agrega, se limpia la búsqueda y se devuelve el foco.
        setSearch("");
        inputRef.current?.focus();
        return;
      }
      // Línea independiente: no se busca ni se fusiona por id (Req 4.3).
      const openPriceLine = buildOpenPriceCartLine(product, result.precio) as ItemCart;
      setCart((prev) => [...prev, openPriceLine]);
      playAddProductSound();
      setSearch("");
      setProducts([]);
      setTimeout(() => inputRef.current?.focus(), 100);
      return;
    }

    // 🔢 Producto con precio escalonado (tiered): pedir cantidad y aplicar el
    // precio del tramo. Flujo independiente de presentaciones/granel.
    if (product.pricingMode === "tiered" && product.priceTiers && product.priceTiers.length > 0) {
      const tierResult = await TieredQuantityModal(product);
      if (!tierResult) {
        setSearch("");
        inputRef.current?.focus();
        return;
      }
      // Validar stock si maneja inventario.
      if (product.trackInventory && product.id !== 1) {
        try {
          const inventory = await getProductInventory(product.id);
          if (inventory && inventory.currentStock < tierResult.cantidad) {
            Swal.fire({
              icon: "warning",
              title: "Stock insuficiente",
              html: `<p>Stock disponible: <strong>${inventory.currentStock}</strong></p><p>Stock requerido: <strong>${tierResult.cantidad}</strong></p>`,
              confirmButtonText: "Entendido",
            });
            setSearch("");
            inputRef.current?.focus();
            return;
          }
        } catch (error) {
          console.error("Error validando stock:", error);
        }
      }

      const tierItem: ItemCart = {
        ...product,
        quantity: tierResult.cantidad,
        price: tierResult.unitPrice,
      };
      setCart((prev) => {
        // Mismo producto tiered: reemplazar cantidad recalculando el tramo.
        const existing = prev.find(
          (it) => it.id === product.id && !it.selectedPresentation
        );
        if (existing) {
          const newQty = existing.quantity + tierResult.cantidad;
          const newPrice = resolveTierUnitPrice(product.priceTiers!, newQty);
          return prev.map((it) =>
            it.id === product.id && !it.selectedPresentation
              ? { ...it, quantity: newQty, price: newPrice }
              : it
          );
        }
        return [...prev, tierItem];
      });
      playAddProductSound();
      setSearch("");
      setProducts([]);
      setTimeout(() => inputRef.current?.focus(), 100);
      return;
    }

    // 🏭 PRIMERO: Validar stock si el producto rastrea inventario
    if (product.trackInventory && product.id !== 1) {
      try {
        const inventory = await getProductInventory(product.id);
        if (inventory) {
          // Calcular cantidad que se va a agregar
          
          // Si tiene presentaciones, calcular después de seleccionar
          // Por ahora validamos después de seleccionar presentación
        }
      } catch (error) {
        console.error("Error verificando inventario:", error);
        // Continuar sin validar si hay error
      }
    }

    // 👇 PRIMERO: Verificar si el producto tiene presentaciones
    let granelDataFromPresentation: { cantidad: number; precio: number } | undefined;
    if (product.presentations && product.presentations.length > 0) {
      const presentationResult = await PresentationModal(product);
      if (presentationResult) {
        selectedPresentation = presentationResult.presentation;
        presentationQuantity = presentationResult.quantity;

        // El flujo granel (cantidad decimal libre) SOLO aplica a la presentación base.
        // Una presentación no base (ej: Bulto) siempre se vende a precio fijo:
        // unitPrice * quantity * cantidad de presentaciones.
        const isBasePresentation =
          selectedPresentation.isDefault || selectedPresentation.quantity === 1;

        // Si tiene datos granel Y es la presentación base, usarlos.
        if (presentationResult.granelData && isBasePresentation) {
          granelDataFromPresentation = presentationResult.granelData;
          quantity = granelDataFromPresentation.cantidad;
        } else {
          quantity = selectedPresentation.quantity * presentationQuantity; // Total de unidades
        }
        
        // 🏭 Validar stock después de seleccionar presentación
        if (product.trackInventory && product.id !== 1) {
          try {
            const inventory = await getProductInventory(product.id);
            if (inventory && inventory.currentStock < quantity) {
              Swal.fire({
                icon: "warning",
                title: "Stock insuficiente",
                html: `
                  <p>Stock disponible: <strong>${inventory.currentStock}</strong></p>
                  <p>Stock requerido: <strong>${quantity}</strong></p>
                  <p>Faltan: <strong>${quantity - inventory.currentStock}</strong> unidades</p>
                `,
                confirmButtonText: "Entendido",
              });
              setSearch("");
              inputRef.current?.focus();
              return;
            }
          } catch (error) {
            console.error("Error validando stock:", error);
          }
        }
      } else {
        addCart = false;
        console.log('Selección de presentación cancelada');
        setSearch("");
        inputRef.current?.focus();
        return;
      }
    } else {
      // 🏭 Validar stock para productos sin presentaciones
      if (product.trackInventory && product.id !== 1) {
        try {
          const inventory = await getProductInventory(product.id);
          if (inventory && inventory.currentStock < quantity) {
            Swal.fire({
              icon: "warning",
              title: "Stock insuficiente",
              html: `
                <p>Stock disponible: <strong>${inventory.currentStock}</strong></p>
                <p>Stock requerido: <strong>${quantity}</strong></p>
                <p>Faltan: <strong>${quantity - inventory.currentStock}</strong> unidades</p>
              `,
              confirmButtonText: "Entendido",
            });
            setSearch("");
            inputRef.current?.focus();
            return;
          }
        } catch (error) {
          console.error("Error validando stock:", error);
        }
      }
    }

    // Si no tiene presentaciones o ya se seleccionó una, continuar con el flujo normal
    // Solo abrir GranelModal si NO se ingresaron datos granel en el PresentationModal
    if (addCart && product.saleType === 'Granel' && !product.presentations?.length) {
         // Si el producto granel tiene promoción vigente, usar el precio promocional
         // como precio unitario en el modal.
         const granelUnitPrice = isPromoActive(product)
           ? (product.promoPrice as number)
           : undefined;
         const result = await GranelModal(product, granelUnitPrice);
          if (result) {
            quantity = result.cantidad;
             console.log('Se vendió:', result.cantidad, 'kg a', result.precio, 'MXN');
            // Aquí puedes actualizar tu carrito o llamar una API
          } else {
            addCart = false;
            console.log('Venta cancelada');
            setSearch("");
            inputRef.current?.focus();
          }
    }
    //Code Product Comun
    if (addCart && product.code === '000000') {
      addCart = false;
        const result = await ProductComunModal(product);
        setProducts([]);
        if (result) {
            quantity = result.cantidad;
            console.log( 'Se vendio:',result.nombre, '--Cantidad-', result.cantidad, '-Precio-', result.precio, 'MXN');
            //product.name = result.nombre;
            //product.price = result.precio;  
            setCart((prev) => {
              return [...prev, {...product, name:result.nombre, price:result.precio, quantity}];
            });
            
            // Reproducir sonido de confirmación
            playAddProductSound();
            
            // Aquí puedes actualizar tu carrito o llamar una API
        } else {
            console.log('Venta cancelada');
            setSearch("");
            setTimeout(() => {
              inputRef.current?.focus();
            }, 100);
        }
    }
    if (addCart) {
      // Calcular el precio según la presentación seleccionada o datos granel
      let finalPrice: number;
      let finalQuantity: number = quantity;
      
      if (granelDataFromPresentation) {
        console.log('granelDataFromPresentation', granelDataFromPresentation);
        // Para productos granel con presentación base, guardar el precio total
        // y la cantidad granel (kg, L, etc.)
        // El precio total se guarda directamente, no se divide
        finalPrice = granelDataFromPresentation.precio; // Precio total ingresado
        finalQuantity = granelDataFromPresentation.cantidad; // Cantidad granel (kg, L, etc.)
      } else if (selectedPresentation) {
        finalPrice = selectedPresentation.unitPrice;
        finalQuantity = selectedPresentation.quantity * presentationQuantity;
      } else {
        // Producto simple: aplicar precio de promoción si está vigente.
        finalPrice = isPromoActive(product) ? (product.promoPrice as number) : product.price;
      }

      // Crear el item del carrito
      const cartItem: ItemCart = {
        ...product,
        quantity: finalQuantity,
        price: finalPrice, // Para granel con presentación base, este es el precio total
        selectedPresentation,
        presentationQuantity: granelDataFromPresentation ? finalQuantity : presentationQuantity,
      };

      setCart((prev) => {
        // Verificar si ya existe el mismo producto con la misma presentación
        const existing = prev.find((item) => {
          if (item.id !== product.id) return false;
          
          // Si ambos tienen presentación, comparar por ID de presentación
          if (selectedPresentation && item.selectedPresentation) {
            return item.selectedPresentation.id === selectedPresentation.id;
          }
          
          // Si ninguno tiene presentación, es el mismo item
          if (!selectedPresentation && !item.selectedPresentation) {
            return true;
          }
          
          return false;
        });

        if (existing) {
          return prev.map((item) => {
            const isSameItem = item.id === product.id && 
              ((selectedPresentation && item.selectedPresentation && 
                item.selectedPresentation.id === selectedPresentation.id) ||
               (!selectedPresentation && !item.selectedPresentation));
            
            if (isSameItem) {
              console.log('isSameItem', isSameItem);
              // Para productos granel con presentación base, sumar cantidades y precios totales
              if (granelDataFromPresentation) {
                const totalCantidad = item.quantity + finalQuantity;
                const totalPrecio = item.price + finalPrice;
                return {
                  ...item,
                  quantity: totalCantidad,
                  price: totalPrecio, // Suma de precios totales
                };
              }
              
              return { 
                ...item, 
                quantity: item.quantity + finalQuantity,
                presentationQuantity: item.presentationQuantity 
                  ? (item.presentationQuantity + presentationQuantity)
                  : presentationQuantity,
              };
            }
            return item;
          });
        }
        return [...prev, cartItem];
      });
      
      // Reproducir sonido de confirmación
      playAddProductSound();
      
      const presentationName = selectedPresentation 
        ? ` (${selectedPresentation.name})` 
        : '';
      
      Swal.fire({
            icon: 'success',
            title: `${product.name}${presentationName} agregado`,
            timer: 2000,
            showConfirmButton: false,
          });
      setProducts([])
   } 
  };

  // Función para agregar producto desde la calculadora
  const handleCalculatorAdd = (product: Product, quantity: number, productName: string) => {
    // Agregar al carrito
    setCart((prev) => {
      return [...prev, {
        ...product,
        name: productName,
        quantity,
      }];
    });

    // Reproducir sonido de confirmación
    playAddProductSound();

    // Incrementar contador para siguiente producto
    setProductCounter((prev) => prev + 1);
  };

  const handleRemove = (id: number, name: string, presentationId?: number) => {
    setCart((prev) => prev.filter((item) => {
      // Líneas del Bloque_Folio: la eliminación individual es no-op (Req 3.3).
      // Solo se pueden quitar en bloque mediante "Quitar folio" (tarea 9.5).
      const isFolioLine = item.folioBlockId !== undefined;

      // Si se especifica presentationId, comparar también por presentación
      if (presentationId !== undefined) {
        const matches =
          item.id === id &&
          item.name === name &&
          item.selectedPresentation?.id === presentationId;
        return !(matches && !isFolioLine);
      }
      // Si no hay presentación, comparar solo por id y name
      const matches = item.id === id && item.name === name && !item.selectedPresentation;
      return !(matches && !isFolioLine);
    }));
  };

  /**
   * Quita el Bloque_Folio completo del carrito como una sola unidad (Req 3.5):
   * elimina todas las líneas con `folioBlockId === loadedFolio.pendingSaleId`,
   * conserva los Productos_Extra y limpia `loadedFolio`. NO toca la base de
   * datos: la Venta_Pendiente permanece con estado `PENDING` (Req 3.6).
   */
  const handleRemoveFolioBlock = () => {
    if (!loadedFolio) return;
    const folioId = loadedFolio.pendingSaleId;
    setCart((prev) => removeFolioBlockLines(prev, folioId));
    setLoadedFolio(null);
  };

  // El detalle a entregar por la Caja_Auxiliar (Req 6.1, 6.2) se deriva con la
  // función pura `getFolioDeliveryDetail(cart, folioId)` en el punto de consumo
  // (Vista_Mis_Folios), filtrando las líneas propias del Folio cargado y
  // excluyendo los Productos_Extra.

  // Función para actualizar cantidad de productos por pieza
  const handleUpdateQuantity = (
    id: number,
    presentationId: number | undefined,
    change: number,
    itemName?: string,
    itemPrice?: number
  ) => {
    setCart((prev) =>
      prev.map((item) => {
        // Para productos no registrados (id: 1, code: '000000'), usar name y price para identificarlos únicamente
        const isUnregisteredProduct = item.id === 1 && item.code === '000000';
        
        let isSameItem: boolean;
        if (isUnregisteredProduct && itemName !== undefined && itemPrice !== undefined) {
          // Para productos no registrados, verificar id, name y price
          isSameItem =
          item.id === id &&
            item.name === itemName &&
            item.price === itemPrice &&
          ((presentationId !== undefined &&
            item.selectedPresentation?.id === presentationId) ||
            (presentationId === undefined && !item.selectedPresentation));
        } else {
          // Para productos normales, usar la lógica original
          isSameItem =
            item.id === id &&
            ((presentationId !== undefined &&
              item.selectedPresentation?.id === presentationId) ||
              (presentationId === undefined && !item.selectedPresentation));
        }

        if (isSameItem) {
          // Bloque_Folio: las líneas provenientes de un folio son inmutables.
          // El cambio de cantidad es no-op (Req 3.2); la línea queda idéntica.
          if (item.folioBlockId !== undefined) {
            return item;
          }

          // Precio Abierto: la cantidad es inmutable en 1. tryUpdateQuantity
          // garantiza que estas líneas nunca se modifiquen (Req 4.2).
          if (isOpenPrice(item)) {
            return tryUpdateQuantity(item, change);
          }

          // Solo permitir actualizar cantidad para productos "Pieza" sin presentaciones
          // o productos con presentaciones que no sean granel
          const isPieza = item.saleType?.toLowerCase() === 'pieza';
          const hasNoPresentation = !item.selectedPresentation;
          
          if (isPieza && hasNoPresentation) {
            const newQuantity = Math.max(1, item.quantity + change);
            return {
              ...item,
              quantity: newQuantity,
            };
          }
        }
        return item;
      })
    );
  };

  // Calcular total considerando presentaciones y productos granel
  const total = cart.reduce((acc, item) => {
    const isBasePres =
      !!item.selectedPresentation &&
      (item.selectedPresentation.isDefault || item.selectedPresentation.quantity === 1);
    // Granel real: solo la presentación base de un producto granel. El price ya es el total.
    if (item.saleType === 'Granel' && isBasePres) {
      return acc + item.price;
    }
    // Cualquier presentación (base fija o no base, ej: Bulto):
    // precio por unidad base * unidades por presentación * cantidad de presentaciones.
    if (item.selectedPresentation && item.presentationQuantity) {
      const totalUnits = item.selectedPresentation.quantity * item.presentationQuantity;
      return acc + (item.selectedPresentation.unitPrice * totalUnits);
    }
    // Si no tiene presentación, usar el cálculo normal
    return acc + (item.price * item.quantity);
  }, 0);

  /**
   * Regresa al monedero un cobro cuya venta no se pudo guardar. Devuelve true si
   * el saldo se regresó (o no había cobro de monedero).
   */
  const rollbackWalletCharge = async (charge?: ConfirmPaymentData["walletCharge"]): Promise<boolean> => {
    if (!charge) return true;
    try {
      await reverseWalletCharge(charge.chargeId, "La venta no se pudo guardar en el POS");
      return true;
    } catch (error) {
      console.error("No se pudo reversar el cobro del monedero:", charge.reference, error);
      return false;
    }
  };

  const confirmPayment = async (data: ConfirmPaymentData) => {
    console.log("💰 Confirmando pago, datos recibidos:", {
      paymentType: data.paymentType,
      amountReceived: data.amountReceived,
      containersDepositInfo: data.containersDepositInfo,
      selectedClient,
      activeShift: activeShift?.id,
    });

    // Validar que haya turno activo
    if (!activeShift) {
      // El monedero ya se había cobrado en el modal: regresar el saldo.
      const walletReturned = await rollbackWalletCharge(data.walletCharge);
      Swal.fire({
        icon: "warning",
        title: "Turno no activo",
        text:
          "Debe abrir un turno de caja antes de realizar ventas" +
          (data.walletCharge
            ? walletReturned
              ? ". El saldo del monedero fue devuelto."
              : `. ATENCIÓN: no se pudo devolver el saldo del monedero (${data.walletCharge.reference}). Avisa al administrador.`
            : ""),
        confirmButtonText: "Abrir Turno",
        showCancelButton: true,
        cancelButtonText: "Cancelar",
      }).then((result) => {
        if (result.isConfirmed) {
          setShowShiftModal(true);
        }
      });
      return;
    }

    setShowModal(false);

    // Venta creada en el POS (a partir de aquí ya no se reversa el monedero).
    let saleCreated = false;

    // Mostrar loading mientras se procesa
    Swal.fire({
      title: "Procesando venta...",
      text: "Por favor espera",
      allowOutsideClick: false,
      didOpen: () => {
        Swal.showLoading();
      },
    });

    try {
      // 👉 tipo para crear ventas (sin id, ni campos anidados)
      type SaleDetailInput = Omit<SaleDetail, "id" | "saleId" | "product">;
      type SaleInput = Omit<Sale, "id" | "details"> & {
        details: SaleDetailInput[];
      };

      const details: SaleDetailInput[] = cart.map((item) => {
        // Precio Abierto: nombre real del producto + saleType propagado, con
        // cantidad 1 y subtotal = precio capturado. Debe evaluarse ANTES de las
        // ramas de granel/presentaciones para que no caiga en "Producto no
        // registrado" y para que los reportes sumen por su producto real (Req 6.3).
        if (isOpenPrice(item)) {
          return buildSaleDetail(item);
        }

        // ¿Es la presentación base? El flujo granel (precio total libre) SOLO aplica a la base.
        const isBasePres =
          !!item.selectedPresentation &&
          (item.selectedPresentation.isDefault || item.selectedPresentation.quantity === 1);
        // Granel real: producto granel vendido en su presentación base (ej: 0.5 kg).
        const isGranelBase = item.saleType === 'Granel' && isBasePres;

        // Calcular subtotal según presentación o producto granel
        let subtotal: number;
        if (isGranelBase) {
          // Granel en base: el price ya es el total ingresado.
          subtotal = item.price;
        } else if (item.selectedPresentation) {
          // Cualquier presentación (base fija o no base, ej: Bulto):
          // precio por unidad base * unidades por presentación * cantidad de presentaciones.
          subtotal = item.selectedPresentation.unitPrice * item.selectedPresentation.quantity * (item.presentationQuantity || 1);
        } else {
          // Sin presentación
          subtotal = item.price * item.quantity;
        }

        // Nombre del producto para el ticket.
        // - Base (1 unidad / isDefault) o sin presentación → solo el nombre.
        // - No base → "Producto (20 Kilogramo por Bulto)".
        const unitNameForName = item.unit?.name || "unidades";
        let productName: string;
        if (!item.selectedPresentation || isBasePres) {
          productName = item.name;
        } else {
          productName = `${item.name} (${item.selectedPresentation.quantity} ${unitNameForName} por ${item.selectedPresentation.name})`;
        }

        // Precio unitario usado (por unidad base).
        let unitPrice: number;
        if (isGranelBase) {
          // Para granel en base, calcular precio unitario (precio total / cantidad).
          unitPrice = item.quantity > 0 ? item.price / item.quantity : item.price;
        } else if (item.selectedPresentation) {
          unitPrice = item.selectedPresentation.unitPrice;
        } else {
          unitPrice = item.price;
        }

        // Cantidad total de unidades base.
        const totalQuantity = item.selectedPresentation && item.presentationQuantity
          ? item.selectedPresentation.quantity * item.presentationQuantity
          : item.quantity;

        return {
          quantity: totalQuantity,
          price: unitPrice,
          productName,
          subTotal: subtotal,
          productId: item.id,
          unitAbbrev: item.unit?.abbreviation || null, // Unidad congelada en la venta
        };
      });
      
      // Determinar el método de pago para guardar
      let paymentMethod = data.paymentType;
      // Referencias de un pago mixto, combinadas en el único campo de la venta.
      let mixedReference: string | undefined;
      if (data.paymentType === "mixto") {
        // Formato: "Mixto (Efectivo: $X, Tarjeta: $Y, Transferencia: $Z, Monedero: $W)"
        // Solo se incluyen los métodos con monto (efectivo = solo productos).
        const parts = data.mixedParts ?? {
          cash: data.cashAmount || 0,
          card: data.cardAmount || 0,
          transfer: 0,
          wallet: 0,
        };
        paymentMethod = buildMixedPaymentMethod(parts);
        mixedReference = buildMixedReference(data.mixedReferences);
      } else if (data.paymentType === "regalo") {
        paymentMethod = "Regalo";
      } else if (data.paymentType === "transferencia") {
        paymentMethod = PAYMENT_METHOD_TRANSFER;
      } else if (data.paymentType === "monedero") {
        paymentMethod = PAYMENT_METHOD_WALLET;
      }

      // Monedero: ligar la tarjeta con un cliente del POS (si el cajero lo pidió).
      // Si el cliente de la venta es Público en General, se usa/crea el cliente del dueño.
      let saleClientName = client;
      if (data.walletCharge?.linkClient) {
        try {
          const owner = data.walletCharge.owner;
          const { client: linked } = await linkOnlineClient({
            onlineUserId: owner.userId,
            clientId: selectedClient?.id,
            name: owner.name,
            phone: owner.phone,
          });
          saleClientName = linked.name;
          setClient(linked.name);
          setSelectedClient(linked);
        } catch (linkError) {
          // No bloquea la venta: el cobro ya se hizo y la venta se guarda con el cliente actual.
          console.error("No se pudo ligar el monedero con el cliente:", linkError);
        }
      }

      // IMPORTANTE: El total de la venta es solo el subtotal de productos
      // El depósito de envases NO se suma al total de la venta porque:
      // 1. Se registra como movimiento de efectivo (ENTRADA) separado
      // 2. Esto permite que el cierre de turno cuadre correctamente
      // 3. El cliente paga el total (productos + depósito), pero la venta solo registra productos
      const sale: Omit<SaleInput, "createdAt"> = {
        folio: "",
        total: total, // Solo subtotal de productos (sin depósito de envases)
        status: "Pagado",
        paymentMethod: paymentMethod,
        clientName: saleClientName,
        createdBy: selectedCashier?.name || undefined, // Cajero que registró la venta
        amountReceived: data.amountReceived, // Monto recibido (efectivo)
        paymentReference: mixedReference || data.paymentReference || undefined, // Folio/ref (por método en mixto)
        details,
        branch,
        cashRegister,
        // Origen de la venta y vínculo con el folio cargado (Req 4.1, 9.3).
        // Si hay un Bloque_Folio cargado, la venta proviene de una Venta_Pendiente;
        // el backend marcará el folio como PAID de forma atómica. Si no, es directa.
        // Origen según el bloque cargado:
        // - PENDING_SALE: folio de caja → envía pendingSaleId para marcar PAID.
        // - ONLINE: pedido de la tienda online → envía onlineOrderId (sin pendingSaleId).
        // - sin bloque: venta directa.
        origin: loadedFolio
          ? loadedFolio.source === "ONLINE"
            ? "ONLINE"
            : "PENDING_SALE"
          : "DIRECT",
        sourceCashRegister: loadedFolio?.cashRegister,
        pendingSaleId:
          loadedFolio?.source === "PENDING_SALE" ? loadedFolio.pendingSaleId : undefined,
        onlineOrderId:
          loadedFolio?.source === "ONLINE"
            ? String(loadedFolio.onlineOrderId)
            : undefined,
        paidBy: selectedCashier?.name,
      };
      
      // 1️⃣ Crear la venta
      const responseCreateSale = await createSale(sale);
      saleCreated = true;
      console.log("responseCreateSale", responseCreateSale);
      
      // 1.5️⃣ Si hay depósito de envases, crear movimiento de efectivo y guardar depósito
      console.log("🔍 Verificando condiciones para crear movimiento de envases:", {
        hasContainersDepositInfo: !!data.containersDepositInfo,
        containersTotal: data.containersDepositInfo?.total,
        hasSelectedClient: !!selectedClient,
        hasActiveShift: !!activeShift,
        activeShiftId: activeShift?.id,
        client,
      });

      if (data.containersDepositInfo && data.containersDepositInfo.total > 0 && selectedClient && activeShift) {
        try {
          console.log("🍺 Creando movimiento de efectivo por depósito de envases:", {
            containersDepositInfo: data.containersDepositInfo,
            selectedClient: selectedClient.id,
            activeShift: activeShift.id,
            client,
          });

          // Preparar detalles de envases para las notas
          const containersDetails = data.containersDepositInfo.details
            .map(detail => `${detail.name} (${detail.quantity}) - $${detail.amount.toFixed(2)}`)
            .join(" | ");
          
          // Crear movimiento de efectivo (ENTRADA)
          const cashMovementInput = {
            shiftId: activeShift.id,
            type: "ENTRADA" as const,
            amount: data.containersDepositInfo.total,
            reason: `Importe de envase - ${client}`,
            notes: containersDetails,
          };

          console.log("📝 Datos del movimiento a crear:", cashMovementInput);

          const cashMovement = await createCashMovement(cashMovementInput);
          
          console.log("✅ Movimiento de efectivo creado exitosamente:", cashMovement);

          // Guardar depósitos de envases (uno por cada tipo de envase)
          for (const detail of data.containersDepositInfo.details) {
            // Calcular precio unitario
            const unitPrice = detail.amount / detail.quantity;
            
            await createClientContainerDeposit({
              clientId: selectedClient.id,
              saleId: responseCreateSale.id,
              containerName: detail.name,
              quantity: detail.quantity,
              importAmount: detail.amount,
              unitPrice: unitPrice,
              shiftId: activeShift.id,
              cashMovementId: cashMovement.id,
              notes: `Depósito generado automáticamente por venta #${responseCreateSale.id}`,
              createdBy: selectedCashier?.name || undefined, // Cajero que dio el envase
            });
          }
        } catch (error: any) {
          console.error("❌ Error al crear movimiento de efectivo por depósito de envases:", error);
          console.error("❌ Detalles del error:", {
            message: error?.message,
            response: error?.response?.data,
            status: error?.response?.status,
            stack: error?.stack,
          });
          // No bloquear la venta si falla, pero mostrar advertencia
          Swal.fire({
            icon: "warning",
            title: "Venta completada",
            html: `
              <p>La venta se registró correctamente, pero hubo un error al registrar el depósito de envases.</p>
              <p style="margin-top: 10px; font-size: 0.9rem; color: #dc2626;">
                Error: ${error?.response?.data?.error || error?.message || "Error desconocido"}
              </p>
              <p style="margin-top: 10px;">Por favor regístrelo manualmente.</p>
            `,
            confirmButtonText: "Entendido",
          });
        }
      } else {
        console.warn("⚠️ No se creó movimiento de envases porque faltan condiciones:", {
          hasContainersDepositInfo: !!data.containersDepositInfo,
          containersTotal: data.containersDepositInfo?.total,
          containersCount: data.containersDepositInfo?.count,
          hasSelectedClient: !!selectedClient,
          selectedClientId: selectedClient?.id,
          hasActiveShift: !!activeShift,
          activeShiftId: activeShift?.id,
          activeShiftStatus: activeShift?.status,
        });
      }
      
      // 2️⃣ Si hay crédito, registrarlo
      if (data.creditAmount && data.creditAmount > 0 && selectedClient) {
        try {
          await createCredit({
            clientId: selectedClient.id,
            saleId: responseCreateSale.id,
            amount: data.creditAmount,
            notes: `Crédito generado automáticamente por faltante en venta #${responseCreateSale.id}`,
            createdBy: selectedCashier?.name || undefined,
          });
        } catch (creditError) {
          console.error("Error al crear crédito:", creditError);
          // No bloquear la venta si falla el crédito, pero mostrar advertencia
          Swal.fire({
            icon: "warning",
            title: "Venta completada",
            text: "La venta se registró correctamente, pero hubo un error al registrar el crédito. Por favor regístrelo manualmente.",
            confirmButtonText: "Entendido",
          });
        }
      }
      
      // 3️⃣ Descontar inventario después de crear la venta exitosamente.
      // Incluye los pedidos de la tienda online (origin=ONLINE): sus ítems se
      // resuelven al producto local real por `code` al cargarlos, por lo que el
      // descuento de stock se comporta como una venta normal. Los ítems que no
      // se resolvieron quedan ligados al producto genérico (id 1), que
      // `updateInventoryFromSale` excluye explícitamente, así que no se descuenta
      // stock de productos que no corresponden.
      await updateInventoryFromSale(cart, branch);
      
      // 4️⃣ Limpiar carrito, reiniciar contador, limpiar depósitos y actualizar turno activo
      setCart([]);
      setProductCounter(1); // Reiniciar contador de productos no registrados
      setContainersDepositInfo(null); // Limpiar información de depósitos
      setLoadedFolio(null); // Limpiar el folio cargado tras el cobro exitoso (Req 4.1)
      
      // Actualizar información del turno activo
      await checkActiveShift();
      
      // Mensaje de éxito con desglose si es pago mixto o con crédito
      let successHtml = `
        <p>La venta se registró correctamente.</p>
        <p style="margin-top: 10px; color: #059669; font-weight: 600;">
          Total: ${total.toLocaleString("es-MX", {
            style: "currency",
            currency: "MXN",
          })}
        </p>
      `;

      if (data.paymentType === "mixto" && data.mixedParts) {
        const mxn = (n: number) => n.toLocaleString("es-MX", { style: "currency", currency: "MXN" });
        const rows = [
          ["💵 Efectivo", data.mixedParts.cash],
          ["💳 Tarjeta", data.mixedParts.card],
          ["🏦 Transferencia", data.mixedParts.transfer],
          ["👛 Monedero", data.mixedParts.wallet],
        ] as Array<[string, number]>;
        successHtml += `
          <div style="margin-top: 15px; padding: 12px; background: #f3f4f6; border-radius: 8px;">
            <p style="margin: 0 0 8px 0; font-weight: 600; font-size: 0.9rem;">Desglose de pago:</p>
            ${rows
              .filter(([, amount]) => amount > 0)
              .map(([label, amount]) => `<p style="margin: 4px 0; font-size: 0.9rem;">${label}: <strong>${mxn(amount)}</strong></p>`)
              .join("")}
          </div>
        `;
      }

      if (data.creditAmount && data.creditAmount > 0) {
        successHtml += `
          <div style="margin-top: 15px; padding: 12px; background: #fef3c7; border-radius: 8px; border-left: 4px solid #f59e0b;">
            <p style="margin: 0 0 8px 0; font-weight: 600; font-size: 0.9rem; color: #92400e;">💳 Crédito registrado:</p>
            <p style="margin: 4px 0; font-size: 0.9rem; color: #92400e;">
              Monto a crédito: <strong style="color: #d97706;">${data.creditAmount.toLocaleString("es-MX", {
                style: "currency",
                currency: "MXN",
              })}</strong>
            </p>
            <p style="margin: 4px 0; font-size: 0.85rem; color: #78350f;">
              El crédito ha sido registrado y quedará pendiente de pago.
            </p>
          </div>
        `;
      }

      successHtml += `
        <p style="margin-top: 10px; font-size: 0.9rem; color: #6b7280;">
          El inventario ha sido actualizado automáticamente.
        </p>
      `;

      Swal.fire({
        icon: "success",
        title: "✅ Venta completada",
        html: successHtml,
        timer: 4000,
        showConfirmButton: false,
        didClose: () => {
          // Enfocar el input de búsqueda después de que se cierre el mensaje
          setTimeout(() => {
            if (inputRef.current) {
              // Quitar el foco de cualquier elemento que lo tenga
              if (document.activeElement && document.activeElement instanceof HTMLElement && document.activeElement !== inputRef.current) {
                document.activeElement.blur();
              }
              inputRef.current.focus();
              // Verificar y re-enfocar si es necesario
              setTimeout(() => {
                if (inputRef.current && document.activeElement !== inputRef.current) {
                  if (document.activeElement && document.activeElement instanceof HTMLElement) {
                    document.activeElement.blur();
                  }
                  inputRef.current.focus();
                }
              }, 50);
            }
          }, 100);
        },
      });
      setClient("Publico en General");
      setSelectedClient(null);
    } catch (error) {
      console.error("Error ConfirmPayment", error);
      // Si ya se cobró el monedero y la venta no se guardó, regresar el saldo.
      let walletNote = "";
      if (data.walletCharge && !saleCreated) {
        const returned = await rollbackWalletCharge(data.walletCharge);
        walletNote = returned
          ? " El saldo del monedero fue devuelto."
          : ` ATENCIÓN: no se pudo devolver el saldo del monedero (${data.walletCharge.reference}). Avisa al administrador.`;
      }
      Swal.fire({
        icon: "error",
        title: "Error al procesar la venta",
        text: "No se pudo completar la venta. Por favor intenta de nuevo." + walletNote,
        confirmButtonText: "Entendido",
      });
    }
  };

  // Función para descontar inventario de una venta
  const updateInventoryFromSale = async (cartItems: ItemCart[], branchName: string) => {
    const errors: Array<{ product: string; quantity: number }> = [];

    for (const item of cartItems) {
      // Solo descontar si el producto rastrea inventario y no es producto común
      const hasInventory = item.inventory?.trackInventory || item.trackInventory;
      
      if (hasInventory && item.id !== 1) { // Excluir producto común (id: 1)
        try {
          // Calcular cantidad total a descontar
          const totalQuantity = item.selectedPresentation && item.presentationQuantity
            ? item.selectedPresentation.quantity * item.presentationQuantity
            : item.quantity;

          // Caja donde se ejecuta la venta (para que el Kardex la registre).
          const cashRegister = localStorage.getItem("caja") || undefined;

          // Crear movimiento de inventario (SALIDA)
          await createInventoryMovement({
            productId: item.id,
            type: "SALIDA",
            quantity: totalQuantity,
            reason: "Venta",
            reference: `Venta - ${branchName}`,
            notes: `Venta realizada en ${branchName}. Producto: ${item.name}${item.selectedPresentation ? ` (${item.presentationQuantity}x ${item.selectedPresentation.name})` : ''}`,
            branch: branchName,
            cashRegister,
          });
        } catch (error) {
          console.error(`Error actualizando inventario para producto ${item.id} (${item.name}):`, error);
          const totalQuantity = item.selectedPresentation && item.presentationQuantity
            ? item.selectedPresentation.quantity * item.presentationQuantity
            : item.quantity;
          errors.push({ product: item.name, quantity: totalQuantity });
          // Continuar con los demás productos aunque uno falle
        }
      }
    }

    // Mostrar advertencia si hubo errores (pero no bloquear la venta)
    if (errors.length > 0) {
      Swal.fire({
        icon: "warning",
        title: "Advertencia de inventario",
        html: `
          <p>La venta se completó, pero hubo problemas al actualizar el inventario de algunos productos:</p>
          <ul style="text-align: left; margin-top: 10px; padding-left: 20px;">
            ${errors.map(e => `<li><strong>${e.product}</strong>: ${e.quantity} unidades</li>`).join('')}
          </ul>
          <p style="margin-top: 10px; font-size: 0.9rem; color: #6b7280;">Por favor verifica el inventario manualmente.</p>
        `,
        confirmButtonText: "Entendido",
        confirmButtonColor: "#3b82f6",
      });
    }
  };

  // Abre el modal para guardar venta pendiente (sin el paso previo de confirmación).
  const saleToPending = () => {
    if (cart.length === 0) {
      Swal.fire("No hay Productos seleccionados");
      return;
    }
    setShowSavePendingModal(true);
  };

  // Guarda la venta pendiente. description es opcional (el folio lo genera el backend).
  const handleSavePending = async (description: string) => {
    setShowSavePendingModal(false);
    const clientName = description; // puede venir vacío

    // Calcular el total del carrito
    const total = cart.reduce((sum, item) => {
      const itemPrice = item.selectedPresentation?.unitPrice || item.price;
      const itemQuantity = item.quantity;
      return sum + (itemPrice * itemQuantity);
    }, 0);

    try {
      // Convertir el carrito a formato de detalles de venta pendiente
      console.log('details pendiente', cart)
      const details = cart.map((item) => {
        // Open-price lines serialize to a dedicated pending detail that
        // preserves the captured price (price = basePrice = precio, qty 1).
        if (isOpenPrice(item)) {
          return toPendingDetail(item);
        }

        const itemPrice = item.selectedPresentation?.unitPrice || item.price;
        const itemQuantity = item.selectedPresentation
          ? (item.presentationQuantity ?? item.quantity)
          : item.quantity;

        // ¿Es la presentación base? (isDefault o trae 1 unidad). El granel/precio
        // libre y las presentaciones base usan el subtotal directo.
        const isBasePres =
          !!item.selectedPresentation &&
          (item.selectedPresentation.isDefault ||
            item.selectedPresentation.quantity === 1);
        // subTotal real de la línea:
        // - Presentación NO base (ej: Bulto de 20): precio × unidades × nº presentaciones.
        // - Base / sin presentación: precio × cantidad.
        const subTotal =
          item.selectedPresentation && !isBasePres
            ? itemPrice * item.selectedPresentation.quantity * itemQuantity
            : itemPrice * itemQuantity;

        return {
          productId: item.id,
          quantity: itemQuantity,
          price: itemPrice,
          subTotal: subTotal,
          productName: item.name,
          presentationId: item.selectedPresentation?.id,
          presentationName: item.selectedPresentation?.name,
          saleType: item.saleType || "Pieza",
          basePrice: item.selectedPresentation?.unitPrice || item.price,
        };
      });

      // Guardar en la base de datos
      const pendingSale = await createPendingSale({
        clientName: clientName.trim(),
        total,
        branch: branch || "Sucursal Default",
        cashRegister: cashRegister || "Caja 1",
        status: "PENDING",
        createdBy: selectedCashier?.name || undefined, // Cajero que generó el folio
        details,
      });

      // Limpiar el carrito
      setCart([]);
      setProductCounter(1);
      localStorage.removeItem("cart");

      // Mostrar el folio GRANDE para dárselo al cliente (no desaparece solo:
      // el cajero debe verlo/anotarlo antes de continuar).
      await Swal.fire({
        icon: "success",
        title: "Venta pendiente guardada",
        html: `
          <p style="margin:0 0 10px; color:#475569;">Folio para el cliente:</p>
          <div style="font-size:2.2rem; font-weight:900; color:#d97706; letter-spacing:0.02em; margin-bottom:10px;">
            ${pendingSale.code}
          </div>
          <p style="font-size:0.85rem; color:#64748b; margin:0;">
            Dáselo al cliente para que pase a pagar a caja.
          </p>
          ${pendingSale.clientName ? `<p style="font-size:0.85rem; color:#94a3b8; margin-top:8px;">${pendingSale.clientName}</p>` : ""}
        `,
        confirmButtonText: "Entendido",
        confirmButtonColor: "#16a34a",
      });

      // Enfocar el input de búsqueda después de que desaparezca el mensaje (timer: 2000ms + delay adicional)
      requestAnimationFrame(() => {
        setTimeout(() => {
          if (inputRef.current) {
            // Quitar el foco de cualquier elemento que lo tenga
            if (document.activeElement && document.activeElement instanceof HTMLElement && document.activeElement !== inputRef.current) {
              document.activeElement.blur();
            }
            inputRef.current.focus();
            // Verificar y re-enfocar si es necesario
            setTimeout(() => {
              if (inputRef.current && document.activeElement !== inputRef.current) {
                if (document.activeElement && document.activeElement instanceof HTMLElement) {
                  document.activeElement.blur();
                }
                inputRef.current.focus();
              }
            }, 50);
          }
        }, 100);
      });
    } catch (error) {
      console.error("Error al guardar venta pendiente:", error);
      Swal.fire({
        icon: "error",
        title: "Error",
        text: "No se pudo guardar la venta pendiente. Intenta nuevamente.",
      });
    }
  };

  const showPendingCarts = () => {
    setShowPendingSalesModal(true);
  };

  const handlePendingSaleSelect = (pendingSale: PendingSale) => {
    console.log('pendiente cargar',pendingSale )
    // Metadatos del Bloque_Folio aplicados a cada línea proveniente del folio.
    // Marcan las líneas como inmutables y permiten agruparlas/quitarlas en bloque.
    const folioMeta = {
      folioBlockId: pendingSale.id,
      folioCode: pendingSale.code,
      folioCashRegister: pendingSale.cashRegister,
    };

    // Convertir los detalles de la venta pendiente al formato del carrito
    const cartItems: ItemCart[] = pendingSale.details.map((detail) => {
      // Open-price lines restore directly from the preserved captured price
      // (quantity 1, saleType "PrecioAbierto") without reopening the price modal.
      if (isOpenPrice(detail)) {
        return { ...(fromPendingDetail(detail) as ItemCart), ...folioMeta };
      }

      // Crear un producto básico con la información disponible
      // Nota: No tenemos el producto completo, solo la información del detalle
      const baseProduct: Product = {
        id: detail.productId,
        code: '',
        name: detail.productName || 'Producto',
        status: 1,
        saleType: detail.saleType || 'Pieza',
        price: detail.basePrice || detail.price,
        cost: 0,
        icon: '',
        categoryId: '',
        // Recuperar la unidad de medida del producto para que el carrito
        // muestre "Kilogramo" y no "unidades" al recargar el pendiente.
        unitId: detail.product?.unitId ?? null,
        unit: detail.product?.unit ?? null,
      };
      
      // Crear presentación si existe
      let selectedPresentation: ProductPresentation | undefined;
      if (detail.presentationId && detail.presentationName) {
        selectedPresentation = {
          id: detail.presentationId,
          name: detail.presentationName,
          quantity: detail.product?.presentations?.find(p => p.id === detail.presentationId)?.quantity ?? 1,
          unitPrice: detail.basePrice || detail.price,
        };
      }

      // ¿Es la presentación base? (1 unidad o marcada como default)
      const isBasePres =
        !!selectedPresentation &&
        (selectedPresentation.isDefault || selectedPresentation.quantity === 1);
      // Granel real: producto granel vendido en su presentación base (ej: 0.5 kg).
      const isGranelBase = baseProduct.saleType === 'Granel' && isBasePres;

      // Reconstruir cantidad, precio y presentationQuantity según el caso.
      let cartQuantity: number;
      let cartPrice: number;
      let presentationQuantity: number | undefined;

      if (isGranelBase) {
        // Granel base: quantity es la cantidad granel (kg) con decimales;
        // price es el total de la línea (subTotal). presentationQuantity = cantidad granel.
        cartQuantity = detail.quantity; // ej: 0.5 kg
        cartPrice = detail.subTotal;    // precio total ingresado
        presentationQuantity = detail.quantity;
      } else if (selectedPresentation) {
        // Presentación no base (ej: Bulto): al guardar el pendiente, detail.quantity
        // guarda la CANTIDAD DE PRESENTACIONES (ej: 5 bultos), no las unidades base.
        // Por eso se lee directo como presentationQuantity.
        const unitsPerPres = selectedPresentation.quantity || 1;
        presentationQuantity = detail.quantity; // ej: 5 bultos
        cartQuantity = detail.quantity * unitsPerPres; // unidades base totales (5 * 20 = 100)
        cartPrice = selectedPresentation.unitPrice; // precio por unidad base
      } else {
        // Sin presentación.
        cartQuantity = detail.quantity;
        cartPrice = detail.price;
        presentationQuantity = undefined;
      }

      // Crear el item del carrito marcado como parte del Bloque_Folio inmutable.
      const cartItem: ItemCart = {
        ...baseProduct,
        quantity: cartQuantity,
        price: cartPrice,
        selectedPresentation,
        presentationQuantity,
        ...folioMeta,
      };

      return cartItem;
    });

    // Agregar el Bloque_Folio al carrito SIN borrar la PendingSale (Req 2.1, 3.1).
    // Se conservan los Productos_Extra existentes (líneas sin folioBlockId) y se
    // reemplaza cualquier bloque previamente cargado para evitar duplicados.
    setCart((prev) => {
      const withoutPreviousFolio = prev.filter(
        (item) => item.folioBlockId === undefined
      );
      return [...cartItems, ...withoutPreviousFolio];
    });

    // Registrar el folio cargado para el encabezado del bloque y el cobro (tarea 9.8).
    setLoadedFolio({
      source: "PENDING_SALE",
      pendingSaleId: pendingSale.id,
      code: pendingSale.code,
      cashRegister: pendingSale.cashRegister,
    });

    // Cerrar el modal
    setShowPendingSalesModal(false);

    Swal.fire({
      icon: "success",
      title: "Venta cargada",
      html: `
        <p>La venta <strong>${pendingSale.code}</strong> se cargó correctamente</p>
        <p style="margin-top: 10px;">Cliente: ${pendingSale.clientName || "Sin nombre"}</p>
      `,
      timer: 2000,
      showConfirmButton: false,
    });

    // Enfocar el input de búsqueda después de cargar la venta pendiente
    setTimeout(() => {
      inputRef.current?.focus();
    }, 100);
  };

  // Carga un pedido de la tienda online al carrito como bloque inmutable
  // (mismo mecanismo que el folio: folioBlockId). El cobro generará una venta
  // con origin=ONLINE.
  //
  // Resolución de producto (clave): el `productId` que trae el pedido es el id
  // del producto en la TIENDA ONLINE y NO coincide con el id local. Por eso cada
  // ítem se resuelve contra el catálogo local por `code` (SKU estable):
  //   - Si existe un producto local con ese `code` → se usa ESE producto real
  //     (id, inventario, trackInventory). Al cobrar se comporta como venta
  //     normal y descuenta inventario si el producto lo rastrea.
  //   - Si NO existe (p. ej. producto aún no cargado en esta sucursal) → se liga
  //     al producto genérico `000000` (producto común) cobrando el precio que
  //     trae el pedido. El genérico no descuenta inventario.
  const handleOnlineOrderSelect = async (order: StoreOrder) => {
    const blockMeta = {
      folioBlockId: order.id,
      folioCode: `Pedido ${order.id}`,
      folioCashRegister: order.branch?.name,
    };

    // Resuelve un producto local por `code` (SKU) consultando el backend.
    // NOTA: el estado `products` solo se llena con la búsqueda del cajero, por lo
    // que NO sirve para resolver aquí; hay que ir al backend por cada code.
    // `getProductsFilters` busca por código/nombre; se exige coincidencia EXACTA
    // de `code` para evitar falsos positivos por coincidencia parcial de nombre.
    const resolveLocalProductByCode = async (
      code: string
    ): Promise<Product | undefined> => {
      try {
        const matches = await getProductsFilters(code, true);
        return matches.find((p) => (p.code ?? "").trim() === code);
      } catch (err) {
        console.error(`Error al resolver producto local por code ${code}:`, err);
        return undefined;
      }
    };

    // Producto genérico local (code "000000") usado como respaldo cuando el
    // producto del pedido no existe en el catálogo local.
    const genericMatches = await getProductsFilters("000000", true).catch(
      () => [] as Product[]
    );
    const genericProduct = genericMatches.find((p) => p.code === "000000");

    let unresolvedCount = 0;

    const items = order.items ?? [];

    // Resolver todos los ítems en paralelo (una consulta por code).
    const resolvedProducts = await Promise.all(
      items.map((it) => {
        const code = it.code?.trim();
        return code ? resolveLocalProductByCode(code) : Promise.resolve(undefined);
      })
    );

    const cartItems: ItemCart[] = items.map((it, index) => {
      // La API online entrega cantidad confirmada (si hubo revisión) y precio
      // unitario. No hay presentación/granel ni unidad base: se tratan como
      // líneas simples de precio fijo.
      const qty = it.confirmedQuantity ?? it.quantity;

      // Nombre a mostrar/congelar (incluye presentación si vino informada).
      const displayName = it.presentationName
        ? `${it.productName} (${it.presentationName})`
        : it.productName;

      const localProduct = resolvedProducts[index];

      // Producto efectivo: el local resuelto, o el genérico como respaldo.
      const resolved = localProduct ?? genericProduct;
      if (!localProduct) unresolvedCount += 1;

      const baseProduct: Product = resolved
        ? {
            // Producto local real (o genérico): conserva id, inventario y
            // trackInventory para que el cobro descuente stock correctamente.
            ...resolved,
            // El nombre y precio se congelan con lo que trae el pedido online.
            name: displayName,
            price: it.unitPrice,
          }
        : {
            // Último respaldo (no debería ocurrir si existe el genérico): línea
            // suelta no ligada a inventario.
            id: 1,
            code: "000000",
            name: displayName,
            status: 1,
            saleType: "Pieza",
            price: it.unitPrice,
            cost: 0,
            icon: "",
            categoryId: "",
          };

      return {
        ...baseProduct,
        quantity: qty,
        price: it.unitPrice,
        ...blockMeta,
      };
    });

    // Reemplaza cualquier bloque previo; conserva los Productos_Extra.
    setCart((prev) => {
      const withoutPreviousBlock = prev.filter(
        (item) => item.folioBlockId === undefined
      );
      return [...cartItems, ...withoutPreviousBlock];
    });

    setLoadedFolio({
      source: "ONLINE",
      pendingSaleId: order.id,
      code: `Pedido ${order.id}`,
      cashRegister: order.branch?.name,
      onlineOrderId: order.id,
    });

    setShowOnlineSalesModal(false);

    // Si algún ítem no se pudo resolver contra el catálogo local, se ligó al
    // producto genérico y no descontará inventario: avisar al cajero.
    const unresolvedNotice =
      unresolvedCount > 0
        ? `<p style="margin-top: 10px; padding: 8px; background: #fef3c7; border-left: 4px solid #f59e0b; border-radius: 6px; font-size: 0.9rem; color: #92400e;">
             ⚠️ ${unresolvedCount} ${unresolvedCount === 1 ? "producto no se encontró" : "productos no se encontraron"} en el catálogo local y se cobrará al precio del pedido sin descontar inventario.
           </p>`
        : "";

    Swal.fire({
      icon: "success",
      title: "Pedido cargado",
      html: `
        <p>El pedido en línea <strong>#${order.id}</strong> se cargó correctamente</p>
        <p style="margin-top: 10px;">Cliente: ${order.user?.name || order.user?.email || "Sin nombre"}</p>
        ${unresolvedNotice}
      `,
      timer: unresolvedCount > 0 ? 4000 : 2000,
      showConfirmButton: false,
    });

    setTimeout(() => {
      inputRef.current?.focus();
    }, 100);
  };

  return (
    <div className="app-sales">
      <div className="sales-container">
        <Header
          title= {branch}
          onBack={onBack}
          backText="← Volver al Menu Principal"
          className=""
        />
        
        {/* Barra de acciones de venta: Turno | Herramientas | Cliente (una fila) */}
        <div className="sales-toolbar">
          {/* Grupo 1: Turno (estado + movimientos + cerrar) */}
          <div className="stb-group stb-shift">
            <div className={`stb-status ${activeShift ? "stb-status--on" : "stb-status--off"}`}>
              <span className="stb-status-dot" />
              <div className="stb-status-text">
                <span className="stb-status-title">
                  {activeShift ? "Turno activo" : "Sin turno"}
                </span>
                {activeShift && (
                  <span className="stb-status-sub">
                    Fondo: ${activeShift.initialCash.toFixed(2)}
                  </span>
                )}
              </div>
            </div>
            {activeShift && (
              <button
                className="stb-btn stb-btn--soft"
                onClick={() => setShowCashMovementModal(true)}
                title="Movimientos de Efectivo"
              >
                💰 Movimientos
              </button>
            )}
            <button
              className={`stb-btn ${activeShift ? "stb-btn--danger" : "stb-btn--success"}`}
              onClick={() => setShowShiftModal(true)}
              title={activeShift ? "Cerrar Turno (F4)" : "Abrir Turno (F4)"}
            >
              {activeShift ? "🔴 Cerrar Turno" : "🟢 Abrir Turno"}
            </button>
            {openShiftsCount > 1 && (
              <button
                className="stb-btn stb-btn--warn"
                onClick={() => setShowShiftModal(true)}
                title="Hay más de un turno abierto en esta caja. Toca para revisarlos."
              >
                ⚠️ {openShiftsCount} turnos abiertos
              </button>
            )}
          </div>

          {/* Grupo 2: Herramientas de venta (verificar precio + promociones) */}
          <div className="stb-group stb-tools">
            <button
              className="stb-btn stb-btn--info"
              onClick={() => setShowPriceCheckModal(true)}
              title="Verificar precio (F6)"
            >
              🔎 Verificar precio
            </button>
            <button
              className="stb-btn stb-btn--promo"
              onClick={() => setShowPromotionsModal(true)}
              title="Productos en promoción"
            >
              🎁 Promociones
            </button>
          </div>

          {/* Grupo 3: Cliente */}
          <div className="stb-group stb-client">
            <button
              className="stb-btn stb-btn--client"
              onClick={() => setShowClientModal(true)}
              title="Click para cambiar cliente"
            >
              👤 {client}
            </button>
          </div>
        </div>

        <div className="venta-main">
          {/* 🔹 Lado izquierdo: productos */}
          <div className="venta-left">
            {!showCalculator ? (
              <>
                <div className="venta-search">
                  <div className="search-input-wrapper">
                    <input
                      ref={inputRef}
                      type="text"
                      placeholder="Buscar producto..."
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      onKeyDown={handleSearchKeyDown}
                      className="search-input-modern"
                    />
                    {search && (
                      <button
                        type="button"
                        className="clear-search-btn"
                        onClick={() => {
                          setSearch("");
                          inputRef.current?.focus();
                        }}
                        onMouseDown={(e) => {
                          e.preventDefault(); // Prevenir que el input pierda el focus
                        }}
                        title="Limpiar búsqueda"
                        aria-label="Limpiar búsqueda"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                  <button
                    className="search-action-btn"
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      const button = e.currentTarget;
                      button.blur();
                      setShowOpenPriceModal(true);
                    }}
                    onMouseDown={(e) => {
                      e.preventDefault();
                    }}
                    title="Agregar producto sin código (F3)"
                  >
                    <span className="sab-icon">➕</span>
                    <span className="sab-text">Sin código</span>
                  </button>
                  <button
                    className="search-action-btn"
                    onClick={() => setShowCategoryModal(true)}
                    title="Buscar productos por categoría"
                  >
                    <span className="sab-icon">📂</span>
                    <span className="sab-text">Categorías</span>
                  </button>
                  <button
                    className="search-action-btn"
                    onClick={() => setShowCalculator(true)}
                    title="Calculadora rápida para agregar productos"
                  >
                    <span className="sab-icon">🧮</span>
                    <span className="sab-text">Calculadora</span>
                  </button>
                </div>
                {products.length > 0 && (
                  <div className="sales-list">
                    {products.map((p, index) => (
                      <div
                        key={p.id}
                        className={`sales-list-item ${activeIndex === index ? "active-row" : ""}`}
                        onClick={() => handleAdd(p)}
                        onMouseEnter={() => setActiveIndex(index)}
                      >
                        {p.icon && <span className="sales-list-icon">{p.icon}</span>}
                        <div className="sales-list-info">
                          <span className="sales-list-name" title={p.name}>{p.name}</span>
                          {p.code && <span className="sales-list-code">{p.code}</span>}
                        </div>
                        <span className="sales-list-price">
                          {isOpenPrice(p) ? (
                            <span className="sales-list-open-price">Precio abierto</span>
                          ) : (
                            p.price.toLocaleString("es-MX", {
                              style: "currency",
                              currency: "MXN",
                            })
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                <FrequentProductsCarousel onSelectProduct={handleAdd} />
              </>
            ) : (
              <QuickAddCalculator
                onClose={() => {
                  setShowCalculator(false);
                  setTimeout(() => {
                    inputRef.current?.focus();
                  }, 100);
                }}
                onAddToCart={handleCalculatorAdd}
                productCounter={productCounter}
              />
            )}

          </div>

          {/* 🔹 Lado derecho: cart */}
          <div className="venta-right">
            {selectedClient && clientPendingCredit > 0 && (
              <div className="client-credit-info">
                <div style={{ display: "flex", alignItems: "center", gap: "6px", marginBottom: "8px" }}>
                  <span>⚠️</span>
                  <span>
                    <strong>Crédito pendiente:</strong>{" "}
                    {clientPendingCredit.toLocaleString("es-MX", {
                      style: "currency",
                      currency: "MXN",
                    })}
                  </span>
                </div>
                <button
                  onClick={async () => {
                    // Asegura tener la lista de créditos cargada (recarga si hace falta).
                    let allPending = clientPendingCredits;
                    if (allPending.length === 0) {
                      try {
                        const pending = await getClientCredits(selectedClient.id, "PENDING");
                        const partiallyPaid = await getClientCredits(selectedClient.id, "PARTIALLY_PAID");
                        allPending = [...pending, ...partiallyPaid];
                        setClientPendingCredits(allPending);
                      } catch (error) {
                        console.error("Error al cargar créditos:", error);
                        return;
                      }
                    }

                    if (allPending.length === 0) {
                      Swal.fire({
                        icon: "info",
                        title: "Sin créditos pendientes",
                        text: "Este cliente no tiene créditos pendientes",
                        confirmButtonText: "Entendido",
                      });
                    } else if (allPending.length === 1) {
                      setSelectedCredit(allPending[0]);
                      setShowCreditPaymentModal(true);
                    } else {
                      // Varios créditos: abrir el modal táctil de selección.
                      setCreditSelectionList(allPending);
                    }
                  }}
                  className="btn-credit-payment"
                >
                  💳 Abonar Crédito
                </button>
              </div>
            )}
            {loadedFolio && (
              <div
                className="folio-block-banner"
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "0.5rem",
                  padding: "0.4rem 0.75rem",
                  margin: "0 0 0.5rem 0",
                  borderLeft: "3px solid #6366f1",
                  background: "#eef2ff",
                  borderRadius: "4px",
                  fontSize: "0.85rem",
                  color: "#4338ca",
                }}
              >
                <span aria-hidden="true">{loadedFolio.source === "ONLINE" ? "🌐" : "🎫"}</span>
                <span>
                  {loadedFolio.source === "ONLINE" ? (
                    <>Pedido en línea <strong>#{loadedFolio.onlineOrderId}</strong></>
                  ) : (
                    <>Folio <strong>{loadedFolio.code}</strong></>
                  )}
                  {loadedFolio.cashRegister && (
                    <> · {loadedFolio.source === "ONLINE" ? "Sucursal" : "Caja de origen"}: <strong>{loadedFolio.cashRegister}</strong></>
                  )}
                </span>
                <button
                  type="button"
                  className="folio-block-remove"
                  onClick={handleRemoveFolioBlock}
                  title="Quitar del carrito (conserva los productos extra)"
                  style={{
                    marginLeft: "auto",
                    padding: "0.2rem 0.6rem",
                    border: "1px solid #c7d2fe",
                    background: "#ffffff",
                    borderRadius: "4px",
                    color: "#4338ca",
                    fontSize: "0.8rem",
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                  }}
                >
                  Quitar folio
                </button>
              </div>
            )}
            <div
              className={`cart-scroll-wrap${cartHiddenAbove > 0 ? " has-hidden-above" : ""}${cartHiddenBelow > 0 ? " has-hidden-below" : ""}`}
            >
            {cartHiddenAbove > 0 && (
              <button
                type="button"
                className="cart-scroll-pill cart-scroll-pill--top"
                onClick={scrollCartToTop}
                aria-label={`Hay ${cartHiddenAbove} ${cartHiddenAbove === 1 ? "producto" : "productos"} más arriba. Ir al inicio de la lista`}
              >
                <span aria-hidden>↑</span>
                {cartHiddenAbove} {cartHiddenAbove === 1 ? "producto" : "productos"} más arriba
              </button>
            )}
            <div className="table-scroll" ref={cartScrollRef}>
              <table className="venta-table">
                <thead>
                  <tr>
                    <th>Producto</th>
                    <th>Cantidad</th>
                    <th>Precio</th>
                    <th>Subtotal</th>
                    <th>
                      <button onClick={() => {
                        setCart([]);
                        setProductCounter(1); // Reiniciar contador al limpiar carrito
                        setLoadedFolio(null); // Vaciar también el folio cargado (evita banner fantasma)
                      }}>❌</button>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {cart.length > 0 ? (
                    cart.map((item, index) => {
                      // Calcular subtotal según presentación
                      const subtotal = item.selectedPresentation && item.presentationQuantity
                        ? item.selectedPresentation.unitPrice * item.selectedPresentation.quantity * item.presentationQuantity
                        : item.price * item.quantity;
                      
                      // ¿La presentación seleccionada es la base? (1 unidad o marcada como default)
                      const isBasePresentation =
                        !!item.selectedPresentation &&
                        (item.selectedPresentation.isDefault || item.selectedPresentation.quantity === 1);

                      // Nombre de la unidad de medida del producto (ej: "Kilogramo").
                      const unitName = item.unit?.name || "unidades";

                      // Nombre a mostrar: siempre solo el nombre del producto (limpio).
                      const displayName = item.name;

                      // Detalle de la presentación (subtexto bajo el nombre), solo si NO es base.
                      // Ej: "20 Kilogramos por Bulto".
                      const presentationDetail =
                        item.selectedPresentation && !isBasePresentation
                          ? `${item.selectedPresentation.quantity} ${unitName} por ${item.selectedPresentation.name}`
                          : null;

                      // Cantidad a mostrar:
                      // - Base → "1 Kilogramo" (cantidad de presentaciones + nombre de la unidad).
                      // - No base → "2 Bultos" (cantidad de presentaciones + nombre presentación pluralizado).
                      // - Sin presentación → cantidad simple.
                      let displayQuantity: React.ReactNode;
                      if (isOpenPrice(item)) {
                        // Precio Abierto: la cantidad siempre es 1 (no editable).
                        displayQuantity = 1;
                      } else if (item.selectedPresentation && item.presentationQuantity) {
                        if (isBasePresentation) {
                          displayQuantity = `${item.presentationQuantity} ${unitName}`;
                        } else {
                          displayQuantity = `${item.presentationQuantity} ${item.selectedPresentation.name}${item.presentationQuantity > 1 ? 's' : ''}`;
                        }
                      } else {
                        displayQuantity = item.quantity;
                      }
                      
                      // Precio unitario a mostrar
                      const displayPrice = item.selectedPresentation
                        ? item.selectedPresentation.unitPrice
                        : item.price;

                      // Línea perteneciente al Bloque_Folio: se resalta con el
                      // mismo acento morado del banner para identificarla a simple vista.
                      const isFolioLine = item.folioBlockId !== undefined;

                      return (
                        <tr
                          key={`${item.id}-${item.selectedPresentation?.id || 'default'}-${index}`}
                          data-cart-row={index}
                          className={
                            [isFolioLine ? "folio-line" : "", cartHighlightIndex === index ? "cart-row-added" : ""]
                              .filter(Boolean)
                              .join(" ") || undefined
                          }
                        >
                          <td>
                            <h4>
                              {displayName}
                              {isFolioLine && (
                                <span className="folio-line-tag" title="Producto del folio (no editable)">
                                  🎫 Folio
                                </span>
                              )}
                              {isPromoActive(item) && !item.selectedPresentation && (
                                <span className="cart-promo-badge">🎁 PROMO</span>
                              )}
                            </h4>
                            {presentationDetail && (
                              <small style={{ color: '#6b7280', fontSize: '0.85rem' }}>
                                {presentationDetail}
                              </small>
                            )}
                          </td>
                          <td>
                            {/* Mostrar controles de cantidad solo para productos "Pieza" sin presentaciones.
                                Precio Abierto se trata como Granel: sin controles +/- y cantidad fija 1.
                                Las líneas del Bloque_Folio son inmutables: se ocultan los controles (Req 3.2). */}
                            {item.folioBlockId === undefined && item.saleType?.toLowerCase() === 'pieza' && !item.selectedPresentation && !isOpenPrice(item) ? (
                              <div className="quantity-controls">
                                <button
                                  className="quantity-btn quantity-btn-minus"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleUpdateQuantity(
                                      item.id, 
                                      item.selectedPresentation?.id, 
                                      -1,
                                      item.name,
                                      item.price
                                    );
                                  }}
                                  title="Disminuir cantidad"
                                >
                                  <span className="quantity-icon">−</span>
                                </button>
                                <span className="quantity-display">{item.quantity}</span>
                                <button
                                  className="quantity-btn quantity-btn-plus"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleUpdateQuantity(
                                      item.id, 
                                      item.selectedPresentation?.id, 
                                      1,
                                      item.name,
                                      item.price
                                    );
                                  }}
                                  title="Aumentar cantidad"
                                >
                                  <span className="quantity-icon">+</span>
                                </button>
                              </div>
                            ) : (
                              <h4>{displayQuantity}</h4>
                            )}
                          </td>
                          <td>
                            <h4>${displayPrice.toFixed(2)}</h4>
                            {item.selectedPresentation && (
                              <small style={{ color: '#6b7280', fontSize: '0.85rem' }}>
                                c/{unitName}
                              </small>
                            )}
                          </td>
                          <td>
                            <h4>${subtotal.toFixed(2)}</h4>
                          </td>
                          <td>
                            {/* Las líneas del Bloque_Folio no se eliminan individualmente (Req 3.3).
                                Se oculta el botón de quitar para esas líneas. */}
                            {item.folioBlockId === undefined && (
                              <button onClick={() => handleRemove(item.id, item.name, item.selectedPresentation?.id)}>
                                ✖
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td
                        colSpan={5}
                        style={{ textAlign: "center", color: "#777" }}
                      >
                        No hay productos agregados
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {cartHiddenBelow > 0 && (
              <button
                type="button"
                className="cart-scroll-pill cart-scroll-pill--bottom"
                onClick={scrollCartToBottom}
                aria-label="Ir al último producto agregado"
              >
                <span aria-hidden>↓</span>
                Ver último
              </button>
            )}
            </div>
            {/**End scroll */}
          </div>
        </div>
      </div>
      <Footer
        cartLength={cart.length}
        total={total}
        onCheckout={handleCheckoutWithContainers}
        onSaleToPending={saleToPending}
        showPendingCarts={showPendingCarts}
        showOnlineSales={() => setShowOnlineSalesModal(true)}
        onlineSalesVisible={isOnlineStoreVisible}
        onFocusSearch={() => {
          setTimeout(() => {
            inputRef.current?.focus();
          }, 100);
        }}
        branch={branch}
        cashRegister={cashRegister}
      />
      <div>
        {showModal && (
          <PaymentModal
            total={total}
            client={selectedClient}
            containersDepositInfo={containersDepositInfo}
            onRequestClient={() => setShowClientModal(true)}
            suspended={showClientModal}
            walletEnabled={isOnlineStoreVisible && globalThis.navigator?.onLine !== false}
            walletBranch={branch}
            cashierName={selectedCashier?.name}
            onClose={() => {
              setShowModal(false);
              setContainersDepositInfo(null); // Limpiar información de depósitos
              // Enfocar el input de búsqueda después de cerrar el modal
              setTimeout(() => {
                inputRef.current?.focus();
              }, 200);
            }}
            onConfirm={confirmPayment}
          />
        )}

        {/* Resumen de Envases (compacto). Resuelve la promesa pendiente. */}
        {containersSummary && (
          <ContainersSummaryModal
            isOpen={true}
            clientName={containersSummary.clientName}
            details={containersSummary.details}
            onCancel={() => {
              containersSummaryResolver.current?.(null);
            }}
            onConfirm={(info) => {
              containersSummaryResolver.current?.(info);
            }}
          />
        )}

        {showOpenPriceModal && (
          <OpenPriceProductsModal
            onClose={() => {
              setShowOpenPriceModal(false);
              // Solo enfocar la búsqueda si no se abrió el modal de precio (SweetAlert2).
              setTimeout(() => {
                const swalContainer = document.querySelector('.swal2-container');
                if (!swalContainer) {
                  inputRef.current?.focus();
                }
              }, 100);
            }}
            onSelectProduct={handleAdd}
          />
        )}
        {showCategoryModal && (
          <CategoryProductModal
            onClose={() => {
              setShowCategoryModal(false);
              // Solo enfocar el input de búsqueda si no se está abriendo un modal de producto
              // (como GranelModal, PresentationModal, etc.)
              setTimeout(() => {
                // Verificar que no haya un modal de SweetAlert2 abierto
                const swalContainer = document.querySelector('.swal2-container');
                if (!swalContainer) {
                  inputRef.current?.focus();
                }
              }, 100);
            }}
            onSelectProduct={handleAdd}
          />
        )}
        {showShiftModal && (
          <ShiftModal
            branch={branch}
            cashRegister={cashRegister}
            onClose={() => {
              setShowShiftModal(false);
              checkActiveShift();
              checkOpenShiftsCount();
              // Enfocar el input de búsqueda después de cerrar el modal
              setTimeout(() => {
                inputRef.current?.focus();
              }, 200);
            }}
            onShiftOpened={(shift) => {
              setActiveShift(shift);
              setShowShiftModal(false);
              // Enfocar el input de búsqueda después de abrir el turno
              setTimeout(() => {
                inputRef.current?.focus();
              }, 200);
            }}
            onShiftClosed={() => {
              setActiveShift(null);
              setShowShiftModal(false);
              // Enfocar el input de búsqueda después de cerrar el turno
              setTimeout(() => {
                inputRef.current?.focus();
              }, 200);
            }}
          />
        )}
        {/* 🔎 Verificador de precios (solo consulta, no afecta el carrito) */}
        <PriceCheckModal
          isOpen={showPriceCheckModal}
          onClose={() => {
            setShowPriceCheckModal(false);
            setTimeout(() => inputRef.current?.focus(), 100);
          }}
        />

        {/* 🎁 Promociones: al elegir un producto se agrega al carrito (precio promo automático) */}
        <PromotionsModal
          isOpen={showPromotionsModal}
          onClose={() => {
            setShowPromotionsModal(false);
            setTimeout(() => inputRef.current?.focus(), 100);
          }}
          onSelectProduct={(p) => handleAdd(p)}
        />

        {/* 🕓 Guardar venta pendiente (descripción o folio automático) */}
        <SavePendingModal
          isOpen={showSavePendingModal}
          total={total}
          itemCount={cart.length}
          onClose={() => {
            setShowSavePendingModal(false);
            setTimeout(() => inputRef.current?.focus(), 100);
          }}
          onConfirm={(label) => handleSavePending(label)}
        />

        {showCashMovementModal && activeShift && (
          <CashMovementModal
            shift={activeShift}
            onClose={() => {
              setShowCashMovementModal(false);
              checkActiveShift(); // Recargar turno para actualizar cálculos
            }}
            onMovementCreated={() => {
              checkActiveShift(); // Recargar turno después de crear movimiento
            }}
            onFocusSearchInput={focusSearchInput}
          />
        )}
        {showCreditPaymentModal && (
          <CreditPaymentModal
            isOpen={showCreditPaymentModal}
            credit={selectedCredit}
            onClose={() => {
              setShowCreditPaymentModal(false);
              setSelectedCredit(null);
            }}
            onPaymentSuccess={async () => {
              // Recargar créditos del cliente
              if (selectedClient?.id) {
                try {
                  const creditSummary = await getClientCreditSummary(selectedClient.id);
                  setClientPendingCredit(creditSummary.totalPending || 0);
                  const pending = await getClientCredits(selectedClient.id, "PENDING");
                  const partiallyPaid = await getClientCredits(selectedClient.id, "PARTIALLY_PAID");
                  setClientPendingCredits([...pending, ...partiallyPaid]);
                } catch (error) {
                  console.error("Error al recargar créditos:", error);
                }
              }
            }}
          />
        )}

        {/* Modal táctil de selección de crédito (cuando el cliente tiene varios) */}
        <CreditSelectionModal
          isOpen={creditSelectionList.length > 0}
          clientName={selectedClient?.name}
          credits={creditSelectionList}
          onClose={() => setCreditSelectionList([])}
          onSelect={(credit) => {
            setCreditSelectionList([]);
            setSelectedCredit(credit);
            setShowCreditPaymentModal(true);
          }}
        />

        {showClientModal && (
          <ClientSelectionModal
            isOpen={showClientModal}
            currentClient={client}
            onClose={() => {
              setShowClientModal(false);
              // Si cerró sin elegir cliente, cancelar el flujo de dejar importe.
              pendingContainerCheckout.current = false;
              // Con el cobro abierto (p. ej. Regalo), el foco se queda en el cobro.
              if (!showModal) {
                setTimeout(() => {
                  inputRef.current?.focus();
                }, 100);
              }
            }}
            onSelect={async (clientName, clientObj) => {
              // Capturar la bandera ANTES de cualquier await / onClose, porque
              // handleSelectClient llama onClose() justo después y éste la borra.
              const resumeContainerCheckout = pendingContainerCheckout.current;
              pendingContainerCheckout.current = false;

              setClient(clientName);
              setSelectedClient(clientObj || null);
              
              // Cargar créditos pendientes del cliente si tiene ID
              if (clientObj?.id) {
                try {
                  const creditSummary = await getClientCreditSummary(clientObj.id);
                  setClientPendingCredit(creditSummary.totalPending || 0);
                  
                  // Cargar lista de créditos pendientes
                  const pending = await getClientCredits(clientObj.id, "PENDING");
                  const partiallyPaid = await getClientCredits(clientObj.id, "PARTIALLY_PAID");
                  setClientPendingCredits([...pending, ...partiallyPaid]);
                } catch (error) {
                  console.error("Error al obtener créditos del cliente:", error);
                  setClientPendingCredit(0);
                  setClientPendingCredits([]);
                }
              } else {
                setClientPendingCredit(0);
                setClientPendingCredits([]);
              }
              
              setShowClientModal(false);

              // Si veníamos del flujo "dejar importe de envases" sin cliente,
              // reanudar directamente con el cliente recién elegido (sin volver
              // a teclear Cobrar y sin depender del estado async).
              if (resumeContainerCheckout) {
                const containers = await checkContainersInCart();
                if (containers.length > 0) {
                  await processContainerDeposit(clientName, containers);
                }
                return;
              }

              if (!showModal) {
                setTimeout(() => {
                  inputRef.current?.focus();
                }, 100);
              }
            }}
          />
        )}
        <PendingSalesModal
          isOpen={showPendingSalesModal}
          onClose={() => {
            setShowPendingSalesModal(false);
            // Enfocar el input de búsqueda después de cerrar el modal
            setTimeout(() => {
              inputRef.current?.focus();
            }, 100);
          }}
          onSelect={handlePendingSaleSelect}
        />
        <OnlineSalesModal
          isOpen={showOnlineSalesModal}
          onClose={() => {
            setShowOnlineSalesModal(false);
            setTimeout(() => {
              inputRef.current?.focus();
            }, 100);
          }}
          onSelect={handleOnlineOrderSelect}
        />
      </div>
    </div>
  );
};

export default salesPage;
