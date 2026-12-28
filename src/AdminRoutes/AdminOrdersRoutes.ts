import { Router } from "express";
import {
  submitOrderToPos,
  syncOrderStatusWithPos,
} from "../AdminControllers/AdminHandleOrdersWithPos";
import {
  adminAddNoteToOrder,
  adminAddOrderTracking,
  adminGenerateBulkPdf,
  adminGetBulkPdf,
  adminSendMessage,
  adminUpdateDeliveryAddress,
  adminUpdateDeliveryCharge,
  adminUpdateDeliveryCost,
  adminUpdateOrderItems,
  adminUpdateOrderStatus,
  adminUpdateProductInOrder,
  getAdminOrderList,
  getAdminOrderListSummary,
  getAdminSingleOrderDetailsById,
  getOrderStatusSummary,
} from "../AdminControllers/AdminOrdersController";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
import PosWebhookVerify from "../Middleware/posWebhookVerify";
const router = Router();

router.get("/get-all", TokenVerify, AdminVerify, getAdminOrderList);
router.get("/list-summary", TokenVerify, AdminVerify, getAdminOrderListSummary);
router.get(
  "/status-wise-summary",
  TokenVerify,
  AdminVerify,
  getOrderStatusSummary
);
router.get("/send-message", TokenVerify, AdminVerify, adminSendMessage);
router.get("/get-pdfs", TokenVerify, AdminVerify, adminGetBulkPdf);
router.post("/generate-bulk", TokenVerify, AdminVerify, adminGenerateBulkPdf);
router.get(
  "/single-order/:orderId",
  TokenVerify,
  AdminVerify,
  getAdminSingleOrderDetailsById
);
router.patch(
  "/update/:orderId",
  TokenVerify,
  AdminVerify,
  adminUpdateOrderStatus
);
router.patch(
  "/add/tracking/:orderId",
  TokenVerify,
  AdminVerify,
  adminAddOrderTracking
);
router.patch(
  "/add/delivery-cost/:orderId",
  TokenVerify,
  AdminVerify,
  adminUpdateDeliveryCost
);
router.patch(
  "/update/delivery-address/:orderId",
  TokenVerify,
  AdminVerify,
  adminUpdateDeliveryAddress
);
router.patch(
  "/update/order-items/:orderId",
  TokenVerify,
  AdminVerify,
  adminUpdateOrderItems
);
router.patch(
  "/add/delivery-charge/:orderId",
  TokenVerify,
  AdminVerify,
  adminUpdateDeliveryCharge
);
router.patch(
  "/remove-product/:orderId",
  TokenVerify,
  AdminVerify,
  adminUpdateProductInOrder
);
router.patch(
  "/add/note/:orderId",
  TokenVerify,
  AdminVerify,
  adminAddNoteToOrder
);

router.post("/send-order-to-pos", TokenVerify, AdminVerify, submitOrderToPos);
router.post("/sync-status-with-pos", PosWebhookVerify, syncOrderStatusWithPos);

export default router;
