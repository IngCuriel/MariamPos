import {getAxiosClient} from "./axiosClient";
import type { Sale } from "../types/index";
import type { SalesSummary, DailySale, TopProduct, PaymentMethod} from "../types/report";


export const getSales = async (): Promise<Sale[]> => {
  const clientAxios = await getAxiosClient();
  const { data } = await clientAxios.get<Sale[]>(`/sales`);
  return data;
};

// Obtiene una venta completa (con sus detalles) por id: GET /sales/:id
// Necesaria para abrir CancelSaleModal/ReturnSaleModal desde listados ligeros
// (p. ej. ShiftSummary.sales) que no incluyen `details`.
export const getSaleById = async (saleId: number): Promise<Sale> => {
  const clientAxios = await getAxiosClient();
  const { data } = await clientAxios.get<Sale>(`/sales/${saleId}`);
  return data;
};

export const getSalesByDateRange = async (startDate:string, endDate:string, cashRegister?: string): Promise<Sale[]> => {
  const params = new URLSearchParams({
    startDate,
    endDate,
  });
  if (cashRegister) {
    params.append('cashRegister', cashRegister);
  }
  const clientAxios = await getAxiosClient();
  const { data } = await clientAxios.get<Sale[]>(`/sales/by-date-range?${params.toString()}`);
  return data;
};

export const createSale = async (sale: Omit<Sale, "id" | 'details' | 'createdAt'>): Promise<Sale> => {
  const clientAxios = await getAxiosClient();
  const { data } = await clientAxios.post<Sale>("/sales", sale);
  return data;
};

// Corrige el método de pago de una venta (solo métodos simples). PATCH /sales/:id/payment-method
export interface SalePaymentCorrection {
  paymentMethod: string; // efectivo | tarjeta | transferencia | monedero | regalo | mixto
  paymentReference?: string;
  mixedParts?: { cash: number; card: number; transfer: number; wallet: number };
  clientName?: string; // Requerido (no Público en General) para regalo
}

export const updateSalePaymentMethod = async (
  saleId: number,
  correction: SalePaymentCorrection
): Promise<Sale> => {
  const clientAxios = await getAxiosClient();
  const { data } = await clientAxios.patch<Sale>(
    `/sales/${saleId}/payment-method`,
    correction
  );
  return data;
};
 
//Reportes
//Devuelve totales generales
export const getSalesSummary  = async (params:Record<string, string>): Promise<SalesSummary> => {
  const query = new URLSearchParams(params).toString();
  const clientAxios = await getAxiosClient();
  const { data } = await clientAxios.get<SalesSummary>(`/sales/summary?${query}`);
  return data;
};

//Devuelve totales generales
export const getDailySales   = async (params:Record<string, string>): Promise<DailySale[]> => {
  const query = new URLSearchParams(params).toString();
  const clientAxios = await getAxiosClient();
  const { data } = await clientAxios.get<DailySale[]>(`/sales/daily?${query}`);
  return data;
};

export const getTopProducts   = async (params:Record<string, string>): Promise<TopProduct[]> => {
  const query = new URLSearchParams(params).toString();
  const clientAxios = await getAxiosClient();
  const { data } = await clientAxios.get<TopProduct[]>(`/sales/top-products?${query}`);
  return data;
};

export const getSalesByPaymentMethod   = async (params:Record<string, string>): Promise<PaymentMethod[]> => {
  const query = new URLSearchParams(params).toString();
  const clientAxios = await getAxiosClient();
  const { data } = await clientAxios.get<PaymentMethod[]>(`/sales/by-payment-method?${query}`);
  return data;
};

export const getSalesByCategory = async (params:Record<string, string>): Promise<{categoryName: string; total: number; quantity: number}[]> => {
  const query = new URLSearchParams(params).toString();
  const clientAxios = await getAxiosClient();
  const { data } = await clientAxios.get(`/sales/by-category?${query}`);
  return data;
};

// Productos más vendidos agrupados por categoría.
export interface CategoryTopProducts {
  categoryName: string;
  total: number;
  quantity: number;
  products: { productName: string; quantity: number; total: number }[];
}

export const getTopProductsByCategory = async (
  params: Record<string, string>
): Promise<CategoryTopProducts[]> => {
  const query = new URLSearchParams(params).toString();
  const clientAxios = await getAxiosClient();
  const { data } = await clientAxios.get<CategoryTopProducts[]>(
    `/sales/top-products-by-category?${query}`
  );
  return data;
};

export const getSalesByClient = async (params:Record<string, string>): Promise<{clientName: string; total: number; count: number}[]> => {
  const query = new URLSearchParams(params).toString();
  const clientAxios = await getAxiosClient();
  const { data } = await clientAxios.get(`/sales/by-client?${query}`);
  return data;
};

export interface DepartmentSale {
  departmentId: string | null;
  departmentName: string;
  icon: string | null;
  total: number;
  quantity: number;
  items: number;
  percentage: number;
}

export interface DepartmentSalesResponse {
  total: number;
  departments: DepartmentSale[];
}

// Ventas agrupadas por departamento (para el modal de venta).
export const getSalesByDepartment = async (
  params: Record<string, string>
): Promise<DepartmentSalesResponse> => {
  const query = new URLSearchParams(params).toString();
  const clientAxios = await getAxiosClient();
  const { data } = await clientAxios.get(`/sales/by-department?${query}`);
  return data;
};


// ---- Reporte "Ventas por clientes" ----
export interface ClientSalesRow {
  name: string;
  isGeneral: boolean;
  revenue: number;
  tickets: number;
  avgTicket: number;
  lastPurchase: string | null;
  prevRevenue: number;
  prevTickets: number;
  sharePct: number;
  pendingCredit: number;
}

export interface ClientAtRiskRow {
  name: string;
  prevRevenue: number;
  prevTickets: number;
  lastPurchase: string | null;
  pendingCredit: number;
}

export interface ClientSalesReport {
  period: { start: string; end: string; days: number; prevStart: string; prevEnd: string };
  totals: {
    revenue: number;
    tickets: number;
    avgTicket: number;
    prevRevenue: number;
    prevTickets: number;
    generalRevenue: number;
    identifiedRevenue: number;
    identifiedClients: number;
  };
  clients: ClientSalesRow[];
  atRisk: ClientAtRiskRow[];
}

export interface ClientSalesDetail {
  topProducts: { name: string; quantity: number; revenue: number }[];
  paymentMix: { method: string; total: number }[];
  recentSales: { id: number; folio?: string | null; createdAt: string; total: number; paymentMethod?: string | null }[];
}

export const getClientSalesReport = async (params: {
  start: string;
  end: string;
  cashRegister?: string;
}): Promise<ClientSalesReport> => {
  const clientAxios = await getAxiosClient();
  const { data } = await clientAxios.get<ClientSalesReport>("/sales/by-client/report", { params });
  return data;
};

export const getClientSalesDetail = async (params: {
  name: string;
  start: string;
  end: string;
  cashRegister?: string;
}): Promise<ClientSalesDetail> => {
  const clientAxios = await getAxiosClient();
  const { data } = await clientAxios.get<ClientSalesDetail>("/sales/by-client/detail", { params });
  return data;
};

// ---- Reporte "Ventas por productos" ----
export interface ProductSalesRow {
  id: number;
  code: string | null;
  name: string;
  category: string;
  department: string;
  departmentIcon: string | null;
  unit: string;
  revenue: number;
  units: number;
  tickets: number;
  avgPrice: number;
  cost: number | null;
  margin: number | null;
  marginPct: number | null;
  sharePct: number;
  abc: "A" | "B" | "C";
  prevRevenue: number;
  prevUnits: number;
  stock: number | null;
  minStock: number | null;
  daysOfCover: number | null;
}

export interface ProductIdleRow {
  id: number;
  code: string | null;
  name: string;
  category: string;
  department: string;
  stock: number;
  tiedCapital: number;
  lastSale: string | null;
}

export interface ProductSalesReport {
  period: { start: string; end: string; days: number; prevStart: string; prevEnd: string };
  totals: {
    revenue: number;
    units: number;
    tickets: number;
    products: number;
    prevRevenue: number;
    prevUnits: number;
    marginAmount: number;
    marginPct: number | null;
    costCoveragePct: number;
    classACount: number;
  };
  products: ProductSalesRow[];
  noMovement: ProductIdleRow[];
}

export interface ProductSalesDetail {
  bucketDays: number;
  series: { date: string; units: number; revenue: number }[];
  topClients: { name: string; units: number; revenue: number }[];
}

export const getProductSalesReport = async (params: {
  start: string;
  end: string;
  cashRegister?: string;
}): Promise<ProductSalesReport> => {
  const clientAxios = await getAxiosClient();
  const { data } = await clientAxios.get<ProductSalesReport>("/sales/by-product/report", { params });
  return data;
};

export const getProductSalesDetail = async (params: {
  productId: number;
  start: string;
  end: string;
  cashRegister?: string;
}): Promise<ProductSalesDetail> => {
  const clientAxios = await getAxiosClient();
  const { data } = await clientAxios.get<ProductSalesDetail>("/sales/by-product/detail", { params });
  return data;
};
