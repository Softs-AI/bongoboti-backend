import { Router } from "express";
import {
  getAnalyticsData,
  getOverallCountForDashboard,
} from "../AdminControllers/AdminDashboardController";
import {
  getSalesInsights,
  getStoreInsights,
} from "../AdminControllers/DashboardInsightsController";
import { getOrdersComparisonReport } from "../AdminControllers/OrderComparisonController";
import {
  getOrdersListForDateRange,
  // getCategoryAndBrandWiseOrdersSummery,
  getOrdersListForLastSevenDays,
  getOrdersListForLastThirtyDays,
  getOrdersListForYear,
  getOrdersSummery,
  getProductWiseSalesSummary,
  getSingleProductWiseSalesSummary,
  getTodaysOrderList,
} from "../AdminControllers/SellSummeryController";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
const router = Router();

router.get("/counts", TokenVerify, AdminVerify, getOverallCountForDashboard);
router.get("/overview", TokenVerify, AdminVerify, getAnalyticsData);
router.get("/sales-insights", TokenVerify, AdminVerify, getSalesInsights);
router.get("/store-insights", TokenVerify, AdminVerify, getStoreInsights);
router.get("/orders-summery", TokenVerify, AdminVerify, getOrdersSummery);
router.get(
  "/todays-orders-summery",
  TokenVerify,
  AdminVerify,
  getTodaysOrderList
);
router.get(
  "/seven-days-orders-summery",
  TokenVerify,
  AdminVerify,
  getOrdersListForLastSevenDays
);
router.get(
  "/thirty-days-orders-summery",
  TokenVerify,
  AdminVerify,
  getOrdersListForLastThirtyDays
);
router.get(
  "/yearly-orders-summery",
  TokenVerify,
  AdminVerify,
  getOrdersListForYear
);
router.get(
  "/custom-orders-summery",
  TokenVerify,
  AdminVerify,
  getOrdersListForDateRange
);
router.get(
  "/orders-comparison",
  TokenVerify,
  AdminVerify,
  getOrdersComparisonReport
);
router.get(
  "/product-wise-sales-summary",
  TokenVerify,
  AdminVerify,
  getProductWiseSalesSummary
);
router.get(
  "/single-product-sales-summary/:productId",
  TokenVerify,
  AdminVerify,
  getSingleProductWiseSalesSummary
);
/* router.get(
  "/category-and-brand-wise-order-summery",
  TokenVerify,
  AdminVerify,
  getCategoryAndBrandWiseOrdersSummery
); */

export default router;
