// Tipos principales de la aplicación

export type ViewType = 'main' | 'help' | 'pos' | 'products' | 'catalog' | 'categories' | 'sales' |'client' | 'report' | 'inventory' | 'users' | 'shift-history' | 'cash-movements-history' | 'copies' | 'containers' | 'kit' | 'suppliers' | 'purchases' | 'account-payables' | 'stale-products';

// Tipos de venta soportados por un producto.
// - "Pieza": venta por unidad con cantidad editable.
// - "Granel": venta por peso/volumen (cantidad fraccionaria).
// - "PrecioAbierto": precio capturado al momento de la venta, cantidad fija 1.
// Se mantiene `string` en la unión por compatibilidad: el formulario de alta/edición
// usa un estado transitorio (p. ej. "" sin seleccionar) y persiste valores de texto libres.
export type SaleType = 'Pieza' | 'Granel' | 'PrecioAbierto';

// Alias tolerante usado en los contratos de datos (Product, carrito, detalles),
// donde el valor puede llegar como texto libre desde el backend o estados de UI.
export type SaleTypeValue = SaleType | (string & {});

// Representa una presentación de un producto (ej: 1 pieza, 1 cono, 1 six)
export interface ProductPresentation {
  id?: number; // ID opcional para presentaciones existentes
  name: string; // Nombre de la presentación (ej: "Pieza", "Cono", "Six")
  quantity: number; // Cantidad de unidades en esta presentación (ej: 1, 30, 6)
  unitPrice: number; // Precio unitario en esta presentación
  isDefault?: boolean; // Indica si es la presentación por defecto (1 pieza)
}

// Tramo de precio escalonado (tiered pricing).
export interface ProductPriceTier {
  id?: number;
  minQty: number;
  maxQty: number | null; // null = "en adelante"
  unitPrice: number;
}

// 🆕 NUEVO: Item de un kit
export interface KitItem {
  id?: number;
  kitId?: number;
  productId: number;
  product?: Product;
  presentationId?: number;
  presentation?: ProductPresentation;
  quantity: number;
  displayOrder?: number;
}

export interface Product {
  id: number;
  code: string | null; // Opcional para permitir códigos generados automáticamente
  name: string;
  status: number;
  saleType: SaleTypeValue; // "Pieza" | "Granel" | "PrecioAbierto" (texto libre tolerado)
  price: number; // Precio base (compatibilidad hacia atrás)
  cost: number;
  icon: string;
  description?: string;
  categoryId: string;
  category?: Category;
  unitId?: number | null; // Unidad de medida (opcional, informativa)
  unit?: UnitOfMeasure | null; // Datos de la unidad (para mostrar)
  pricingMode?: string; // "simple" | "tiered"
  priceTiers?: ProductPriceTier[]; // Tramos de precio (solo si pricingMode = "tiered")
  isPromo?: boolean; // Producto en promoción
  promoPrice?: number | null; // Precio promocional (< price)
  promoEndsAt?: string | Date | null; // Fecha fin opcional
  presentations?: ProductPresentation[]; // Presentaciones opcionales para compatibilidad
  trackInventory?: boolean; // Si el producto maneja inventario
  inventory?: Inventory;
  isFrequent?: boolean; // Producto muy frecuente: aparece en el carrusel de ventas
  isKit?: boolean; // 🆕 NUEVO: Si es un kit/combo
  kitItems?: KitItem[]; // 🆕 NUEVO: Items del kit (solo si isKit = true)
  // Estado de sincronización con la tienda online (solo lectura, lo maneja el
  // backend): "pendiente" = falta enviarlo / "enviado" = ya está en la tienda.
  syncStatus?: string;
}

// Unidad de medida (catálogo informativo): pza, kg, L, caja, etc.
export interface UnitOfMeasure {
  id: number;
  name: string;
  abbreviation: string;
  status?: number | null; // null o != 0 = activo, 0 = inactivo
  branch?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
  _count?: { products: number };
}

export interface CreateUnitInput {
  name: string;
  abbreviation: string;
  status?: number | null;
}

export interface Category {
  id: string;
  name: string;
  description?: string;
  showInPOS?: boolean; 
  createdAt: Date;
  departmentId?: string | null; // Departamento al que pertenece (opcional)
  department?: { id: string; name: string } | null; // Datos del departamento (para mostrar)
}

// Departamento que agrupa categorías (Papelería, Abarrotes, etc.)
export interface Department {
  id: string;
  name: string;
  description?: string | null;
  icon?: string | null;
  status?: number | null; // null o != 0 = activo, 0 = inactivo
  branch?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
  _count?: { categories: number };
}

export interface CreateDepartmentInput {
  name: string;
  description?: string;
  icon?: string;
  status?: number | null;
}

// Prefijo de código ligado a una categoría (catálogo de prefijos).
export interface CategoryCodePrefix {
  id: number;
  categoryId: string;
  prefix: string;
  lastNumber: number;
  padding: number;
  branch?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
  category?: Category | null;
}

export interface CreateCodePrefixInput {
  categoryId: string;
  prefix: string;
  padding?: number;
  lastNumber?: number;
}

// Respuesta del preview del siguiente código.
export interface CodePreview {
  hasPrefix: boolean;
  prefix: string | null;
  nextNumber: number | null;
  code: string | null;
}

export interface Client {
  id: string;
  name: string;
  alias?: string;
  phone?: string; // Número de celular/teléfono
  allowCredit?: boolean; // Si el cliente puede comprar a crédito
  creditLimit?: number;  // Límite de crédito permitido
  onlineUserId?: string | null; // Usuario de la tienda online ligado (monedero)
}

// Representa una venta con su lista de detalles
export interface Sale {
  id: number;
  folio: string;
  total: number;
  status: string; //Pendiente, Pagado
  paymentMethod?: string; // Efectivo, Tarjeta, etc.
  createdAt: Date;
  branch:string, // sucursal
  cashRegister: string,  //Caja de cobro
  clientName?: string;
  createdBy?: string; // Cajero que registró la venta
  amountReceived?: number; // Monto recibido en efectivo
  paymentReference?: string; // Folio/referencia del comprobante (tarjeta)
  shiftId?: number; // Turno de caja en el que se registró la venta
  // Origen de la venta y trazabilidad de folio pendiente (feature pending-sale-payment-status).
  // Opcionales para no afectar las ventas directas existentes.
  origin?: "DIRECT" | "PENDING_SALE" | "ONLINE"; // Clasificación del origen de la venta
  sourceCashRegister?: string | null; // Caja de origen del folio cuando origin = PENDING_SALE
  onlineOrderId?: string | null; // Referencia opcional para pedidos en línea
  pendingSaleId?: number | null; // Id de la Venta_Pendiente cobrada (solo en el payload de cobro)
  paidBy?: string | null; // Cajero que cobró el folio
  cancellation?: SaleCancellation | null; // Datos de la cancelación (solo si status = "Cancelada")
  details: SaleDetail[];
  shift?: {
    id: number;
    shiftNumber: string;
  };
}

// Representa el detalle de una venta
export interface SaleDetail {
  id: number;
  quantity: number;
  price: number;
  productName: string;
  subTotal: number;
  unitAbbrev?: string | null; // Unidad de medida congelada al momento de la venta
  saleType?: SaleTypeValue; // Tipo de venta de la línea ("PrecioAbierto" para precio capturado)
  basePrice?: number; // Precio unitario base congelado (precio capturado en Precio Abierto)
  returnedQuantity?: number; // Cantidad ya devuelta del renglón (misma unidad que `quantity`); disponible = quantity - returnedQuantity
  saleId: number;
  productId: number;
  product: Product;
}

export interface WalletChargeData {
  chargeId: string; // Clave de idempotencia del cobro (sirve para reversarlo)
  reference: string; // WAL-000123
  amount: number;
  balance: number; // Saldo restante
  owner: { userId: number; name: string; phone: string | null };
}

export interface ConfirmPaymentData {
   paymentType: string; // "efectivo" | "tarjeta" | "transferencia" | "monedero" | "mixto" | "regalo"
   amountReceived: number; // Total recibido (para efectivo) o total (para tarjeta/mixto)
   change: number; // Cambio (solo aplica a efectivo)
   cashAmount?: number; // Monto en efectivo (solo para mixto)
   cardAmount?: number; // Monto del segundo método (solo para mixto)
   /** Mixto: monto por método (efectivo solo de productos, sin envases). */
   mixedParts?: { cash: number; card: number; transfer: number; wallet: number };
   /** Mixto: referencia opcional por método sin efectivo. */
   mixedReferences?: { card?: string; transfer?: string; wallet?: string };
   /** Cobro de monedero ya aplicado en la API (hay que reversarlo si la venta no se guarda). */
   walletCharge?: WalletChargeData;
   paymentReference?: string; // Folio/referencia (obligatoria en tarjeta/transferencia/monedero; opcional en mixto)
   creditAmount?: number; // Monto a crédito (si hay faltante y se permite crédito)
   containersDepositInfo?: {
     total: number;
     count: number;
     details: Array<{ name: string; quantity: number; amount: number }>;
   } | null;
}

// ============================================================
// 🏭 MÓDULO DE INVENTARIO
// ============================================================

// Tipos de movimientos de inventario
export type InventoryMovementType = 
  | 'ENTRADA'      // Compra, recepción
  | 'SALIDA'       // Venta, consumo
  | 'AJUSTE'       // Ajuste manual (positivo o negativo)
  | 'TRANSFERENCIA'; // Transferencia entre sucursales

// Representa un movimiento de inventario
export interface InventoryMovement {
  id: number;
  productId: number;
  product?: Product;
  type: InventoryMovementType;
  quantity: number; // Cantidad positiva (se suma o resta según el tipo)
  reason?: string; // Motivo del movimiento
  reference?: string; // Referencia (factura, orden, etc.)
  notes?: string; // Notas adicionales
  createdAt: Date;
  createdBy?: string; // Usuario que realizó el movimiento
  branch?: string; // Sucursal
  cashRegister?: string; // Caja
}

// Representa el inventario actual de un producto
export interface Inventory {
  id: number;
  productId: number;
  product?: Product;
  currentStock: number; // Stock actual
  minStock: number; // Stock mínimo
  maxStock?: number; // Stock máximo (opcional)
  lastMovementDate?: Date; // Fecha del último movimiento
  trackInventory: boolean; // Si se rastrea inventario
  branch?: string; // Sucursal
}

// DTO para crear un movimiento de inventario
export interface CreateInventoryMovementInput {
  productId: number;
  type: InventoryMovementType;
  quantity: number;
  reason?: string;
  reference?: string;
  notes?: string;
  branch?: string;
  cashRegister?: string;
}

// DTO para actualizar stock directamente
export interface UpdateStockInput {
  productId: number;
  newStock: number;
  reason?: string;
  notes?: string;
  branch?: string;
  cashRegister?: string;
}

// ============================================================
// 💰 MÓDULO DE CORTE DE CAJA
// ============================================================

// Estados de un turno de caja
export type ShiftStatus = 'OPEN' | 'CLOSED' | 'CANCELLED';

// Representa un turno/corte de caja
export interface CashRegisterShift {
  id: number;
  shiftNumber: string; // Folio único del turno
  branch: string; // Sucursal
  cashRegister: string; // Caja (ej: "Caja 1")
  cashierName?: string; // Nombre del cajero
  
  // Fechas del turno
  startTime: Date;
  endTime?: Date;
  
  // Fondos
  initialCash: number; // Fondo inicial
  finalCash?: number; // Efectivo contado al cerrar
  expectedCash?: number; // Efectivo esperado (calculado)
  difference?: number; // Diferencia (finalCash - expectedCash)
  
  // Totales por método de pago
  totalCash: number; // Total en efectivo
  totalCard: number; // Total en tarjeta
  totalTransfer: number; // Total en transferencia
  totalWallet?: number; // Total en monedero electrónico (no es efectivo)
  totalOther: number; // Otros métodos
  cancelledSalesCash?: number; // Efectivo de ventas canceladas (no incluido en totalCash)
  
  // Estado
  status: ShiftStatus;
  
  // Observaciones
  notes?: string;
  
  // Relación con ventas
  sales?: Sale[];
  
  createdAt: Date;
  updatedAt: Date;
}

// DTO para abrir un turno
export interface OpenShiftInput {
  branch: string;
  cashRegister: string;
  cashierName?: string;
  initialCash: number;
}

// DTO para cerrar un turno
export interface CloseShiftInput {
  finalCash: number;
  notes?: string;
}

// Resumen de un turno
export interface ShiftSummary {
  shift: {
    id: number;
    shiftNumber: string;
    branch: string;
    cashRegister: string;
    cashierName?: string;
    startTime: Date;
    endTime?: Date;
    status: ShiftStatus;
    initialCash: number;
    finalCash?: number;
    expectedCash?: number;
    difference?: number;
    notes?: string;
  };
  totals: {
    totalCash: number;
    totalCard: number;
    totalTransfer: number;
    totalWallet?: number;
    totalOther: number;
    cancelledSalesCash?: number; // Efectivo de ventas canceladas (no incluido arriba)
  };
  statistics: {
    totalSales: number;
    totalAmount: number;
    averageTicket: number;
  };
  paymentMethods: Record<string, {
    count: number;
    total: number;
  }>;
  sales?: Array<{
    id: number;
    folio?: string;
    total: number;
    paymentMethod?: string;
    clientName?: string;
    createdAt: Date;
    status?: string;
  }>;
  cashMovements?: CashMovement[];
  cashMovementsSummary?: {
    totalEntradas: number;
    totalSalidas: number;
    neto: number;
  };
  creditsInfo?: {
    totalCreditsGenerated: number;
    totalCreditPaymentsCash: number;
    totalCreditPaymentsCard: number;
    totalCreditPaymentsOther: number;
    creditsCount: number;
    paymentsCount: number;
    credits?: ClientCredit[];
    payments?: CreditPayment[];
  };
}

// ============================================================
// 💵 MÓDULO DE MOVIMIENTOS DE EFECTIVO
// ============================================================

// Tipos de movimiento de efectivo
export type CashMovementType = 'ENTRADA' | 'SALIDA';

// Representa un movimiento de efectivo (entrada o salida)
export interface CashMovement {
  id: number;
  shiftId: number;
  type: CashMovementType;
  amount: number;
  reason?: string;
  notes?: string;
  createdBy?: string;
  createdAt: Date;
}

// ============================================================
// 👤 MÓDULO DE USUARIOS/CAJEROS
// ============================================================

export type UserRole = "ADMIN" | "MANAGER" | "CASHIER" | "SUPERVISOR";
export type UserStatus = "ACTIVE" | "INACTIVE";

export interface User {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  username?: string;
  role: UserRole;
  status: UserStatus;
  branch?: string;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

// DTO para crear un movimiento de efectivo
export interface CreateCashMovementInput {
  shiftId: number;
  type: CashMovementType;
  amount: number;
  reason?: string;
  notes?: string;
  createdBy?: string;
}

// ============================================================
// 💳 MÓDULO DE CRÉDITOS
// ============================================================

// Estados de crédito
export type CreditStatus = 'PENDING' | 'PARTIALLY_PAID' | 'PAID';

// Representa un crédito pendiente de un cliente
export interface ClientCredit {
  id: number;
  clientId: string;
  client?: Client;
  saleId: number;
  sale?: Sale;
  originalAmount: number; // Monto original del crédito
  remainingAmount: number; // Monto pendiente por pagar
  paidAmount: number; // Monto total pagado hasta ahora
  status: CreditStatus;
  createdAt: Date;
  updatedAt: Date;
  paidAt?: Date;
  notes?: string;
  createdBy?: string; // Cajero que registró el crédito
  payments?: CreditPayment[];
}

// Representa un abono/pago a un crédito
export interface CreditPayment {
  id: number;
  creditId: number;
  credit?: ClientCredit;
  amount: number;
  paymentMethod?: string;
  notes?: string;
  createdBy?: string;
  shiftId?: number; // Turno de caja en el que se recibió el abono
  createdAt: Date;
}

// DTO para crear un crédito
export interface CreateCreditInput {
  clientId: string;
  saleId: number;
  amount: number;
  notes?: string;
  createdBy?: string; // Cajero que registra el crédito
}

// DTO para registrar un abono
export interface CreateCreditPaymentInput {
  creditId: number;
  amount: number;
  paymentMethod?: string;
  notes?: string;
  createdBy?: string;
  // Sucursal y caja donde se cobra el abono. El backend resuelve el turno
  // activo con estos datos para asociar el abono al corte correcto.
  branch?: string;
  cashRegister?: string;
}

// ============================================================
// 🛒 MÓDULO DE COMPRAS Y PROVEEDORES
// ============================================================

export interface Supplier {
  id: number;
  name: string;
  code?: string | null;
  contactName?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  rfc?: string | null;
  taxId?: string | null;
  notes?: string | null;
  status: number; // 1 = activo, 0 = inactivo
  createdAt: Date;
  updatedAt: Date;
  _count?: {
    purchases?: number;
    accountsPayable?: number;
  };
}

export interface PurchaseDetail {
  id: number;
  purchaseId: number;
  productId: number;
  product?: Product;
  quantity: number;
  unitCost: number;
  subtotal: number;
  discount: number;
  createdAt: Date;
}

export interface Purchase {
  id: number;
  folio: string;
  supplierId: number;
  supplier?: Supplier;
  purchaseDate: Date;
  dueDate?: Date | null;
  total: number;
  subtotal: number;
  tax: number;
  discount: number;
  paymentStatus: string; // PENDING, PARTIAL, PAID
  paymentMethod?: string | null;
  paidAmount?: number;
  balance?: number;
  paidPercentage?: number;
  pendingPercentage?: number;
  invoiceNumber?: string | null;
  notes?: string | null;
  branch?: string | null;
  cashRegister?: string | null;
  details: PurchaseDetail[];
  createdAt: Date;
  updatedAt: Date;
  _count?: {
    payments?: number;
  };
}

export interface AccountPayable {
  id: number;
  purchaseId?: number | null;
  purchase?: Purchase | null;
  supplierId: number;
  supplier?: Supplier;
  amount: number;
  paidAmount: number;
  balance: number;
  dueDate: Date;
  paymentDate?: Date | null;
  status: string; // PENDING, PARTIAL, PAID, OVERDUE
  paymentMethod?: string | null;
  notes?: string | null;
  reference?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreatePurchaseInput {
  supplierId: number;
  purchaseDate?: string;
  dueDate?: string;
  subtotal: number;
  tax?: number;
  discount?: number;
  total: number;
  paymentMethod?: string;
  paymentStatus?: string;
  paidAmount?: number;
  balance?: number;
  paidPercentage?: number;
  pendingPercentage?: number;
  invoiceNumber?: string;
  notes?: string;
  branch?: string;
  cashRegister?: string;
  details: Array<{
    productId: number;
    quantity: number;
    unitCost: number;
    subtotal: number;
    discount?: number;
  }>;
  updateInventory?: boolean;
}

export interface CreateAccountPayableInput {
  purchaseId?: number;
  supplierId: number;
  amount: number;
  dueDate: string;
  paymentMethod?: string;
  notes?: string;
  reference?: string;
}

export interface RegisterPaymentInput {
  paymentAmount: number;
  paymentMethod?: string;
  paymentDate?: string;
  notes?: string;
  reference?: string;
}

export interface PaginatedResponse<T> {
  data: T[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface AccountPayablesSummary {
  total: {
    amount: number;
    paidAmount: number;
    balance: number;
    count: number;
  };
  pending: {
    balance: number;
    count: number;
  };
  partial: {
    balance: number;
    count: number;
  };
  paid: {
    amount: number;
    count: number;
  };
  overdue: {
    balance: number;
    count: number;
  };
}

// ============================================================
// 🔄 MÓDULO DE CANCELACIONES Y DEVOLUCIONES
// ============================================================

// Clasificación del motivo de reversión.
// - "merma": el producto no regresa a existencias (caducidad/defecto).
// - "estandar": el producto regresa a existencias (si trackInventory = true).
export type SaleReversalReasonType = 'merma' | 'estandar';

// Qué pasó con el dinero al cancelar una venta.
export type CancellationMoneyMode = 'efectivo' | 'transferencia' | 'none' | 'sin_cobro';

// Bitácora de una cancelación de venta (registro de auditoría inmutable).
export interface SaleCancellation {
  id: number;
  saleId: number;
  reason: string;
  reasonType: SaleReversalReasonType;
  createdBy?: string | null; // cajera que ejecutó
  branch?: string | null; // sucursal
  cashRegister?: string | null; // caja donde se ejecutó
  shiftId?: number | null; // turno activo donde se ejecutó
  cashMovementId?: number | null; // movimiento de efectivo generado (si hubo)
  refundedAmount: number; // monto devuelto en efectivo (0 si no hubo)
  // Qué pasó con el dinero: efectivo (salió de caja) | transferencia (por fuera) |
  // none (no se devolvió, queda en caja) | sin_cobro (capacitación/prueba: nunca entró dinero).
  // null/undefined en cancelaciones anteriores a este campo.
  refundMethod?: CancellationMoneyMode | null;
  createdAt: Date;
}

// Línea devuelta dentro de una devolución (auditoría por renglón).
export interface SaleReturnLine {
  id: number;
  saleReturnId: number;
  saleDetailId: number;
  quantity: number; // cantidad devuelta en unidad de venta del renglón
  baseUnitQuantity: number; // cantidad equivalente en unidad base
  subTotal: number; // subtotal devuelto de esta línea
  createdAt: Date;
}

// Bitácora de una devolución parcial (registro de auditoría inmutable).
export interface SaleReturn {
  id: number;
  saleId: number;
  reason: string;
  reasonType: SaleReversalReasonType;
  createdBy?: string | null;
  branch?: string | null;
  cashRegister?: string | null;
  shiftId?: number | null;
  cashMovementId?: number | null;
  refundedAmount: number; // suma de subtotales devueltos en efectivo
  lines: SaleReturnLine[];
  createdAt: Date;
}

// Comprobante de cancelación o devolución (Req 10).
export interface ReversalReceipt {
  type: 'CANCELACION' | 'DEVOLUCION'; // identifica claramente la operación (Req 10.3)
  originalFolio: string | null;
  dateTime: string; // ISO
  cashier: string | null;
  branch: string | null;
  cashRegister: string | null;
  reason: string;
  reasonType: SaleReversalReasonType;
  refundedAmount: number; // monto devuelto en efectivo (0 si no hubo)
  refundMethod?: CancellationMoneyMode; // solo cancelación: qué pasó con el dinero
  lines?: Array<{ productName: string; quantity: number; subTotal: number }>; // solo devolución
}

// Request de cancelación: POST /sales/:id/cancel
export interface CancelSaleRequest {
  reason: string; // obligatorio, no vacío (Req 3.1)
  reasonType: SaleReversalReasonType; // clasificación (Req 3.5, 3.7)
  createdBy?: string; // cajera que ejecuta (auditoría)
  branch?: string; // si no viene, se toma de la venta
  cashRegister?: string; // caja donde se ejecuta (para resolver turno activo)
  // Cómo se devuelve el dinero al cliente al cancelar (lo decide la cajera):
  // "efectivo" → salida de efectivo de la caja; "transferencia" → se devuelve
  // por fuera (no toca la caja); "none" → no se devuelve dinero (queda en caja);
  // "sin_cobro" → capacitación/prueba: nunca entró dinero, no cuenta en el corte.
  refundMethod?: CancellationMoneyMode;
}

// Response de cancelación (201)
export interface CancelSaleResponse {
  sale: Sale; // con status = "Cancelada"
  cancellation: SaleCancellation;
  cashMovement: CashMovement | null; // null si no hubo salida de efectivo
  inventoryMovements: InventoryMovement[]; // solo trackInventory = true + estándar
  receipt: ReversalReceipt; // comprobante (Req 10.1)
}

// Request de devolución: POST /sales/:id/return
export interface ReturnSaleRequest {
  reason: string; // obligatorio (Req 3.2)
  reasonType: SaleReversalReasonType;
  createdBy?: string;
  branch?: string;
  cashRegister?: string;
  refundsCash?: boolean; // (compat) si se devuelve dinero físico en efectivo
  // Cómo se devuelve el dinero al cliente: "efectivo" (sale de la caja),
  // "transferencia" (por fuera) o "none" (no se devuelve).
  refundMethod?: "efectivo" | "transferencia" | "none";
  lines: Array<{
    saleDetailId: number; // renglón de la venta
    quantity: number; // cantidad a devolver (en unidad de venta del renglón)
  }>;
}

// Response de devolución (201)
export interface ReturnSaleResponse {
  sale: Sale; // status "Parcialmente Devuelta" | "Devuelta"
  return: SaleReturn; // con lines
  cashMovement: CashMovement | null;
  inventoryMovements: InventoryMovement[];
  receipt: ReversalReceipt; // comprobante (Req 10.2)
}

// ============================================================
// ⚡ ELECTRON API TYPES
// ============================================================

declare global {
  interface Window {
    electronAPI?: {
      openExternal: (url: string) => Promise<{ success: boolean; error?: string }>;
      isElectron: boolean;
      onCheckOpenShifts?: (callback: () => void) => void;
      respondOpenShifts?: (hasShifts: boolean) => void;
      onShowShiftReminderOnClose?: (callback: () => void) => void;
      notifyAppClose?: (shouldClose: boolean) => void;
    };
  }
}

