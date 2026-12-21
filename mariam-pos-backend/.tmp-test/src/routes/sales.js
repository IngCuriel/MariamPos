import express from "express";
import { getClientSalesReport, getClientSalesDetail } from "../controllers/clientSalesReportController.js";
import { getProductSalesReport, getProductSalesDetail } from "../controllers/productSalesReportController.js";
 import { createSales, getSales, getSalesById, getSalesByDateRange, getSalesSummary, getDailySales, getTopProducts, getSalesByPaymentMethod, getSalesByCategory, getTopProductsByCategory, getSalesByDepartment, getSalesByClient, updateSalePaymentMethod} from "../controllers/salesController.js";
const router = express.Router();

// 🟢 Rutas específicas primero
router.get("/by-date-range", getSalesByDateRange);
router.get("/summary", getSalesSummary)
router.get("/daily", getDailySales)
router.get("/top-products", getTopProducts)
router.get("/by-payment-method", getSalesByPaymentMethod)
router.get("/by-category", getSalesByCategory)
router.get("/top-products-by-category", getTopProductsByCategory)
router.get("/by-department", getSalesByDepartment)
router.get("/by-client", getSalesByClient)
router.get("/by-client/report", getClientSalesReport)
router.get("/by-client/detail", getClientSalesDetail)
router.get("/by-product/report", getProductSalesReport)
router.get("/by-product/detail", getProductSalesDetail)

// 🟢 Rutas generales después
router.get("/", getSales);
router.get("/:id", getSalesById);
router.post("/", createSales);
router.patch("/:id/payment-method", updateSalePaymentMethod);

export default router;