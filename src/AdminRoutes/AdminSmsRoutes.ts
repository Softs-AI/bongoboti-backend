import { Router } from "express";
import {
  adminGetAllSmsHistory,
  adminGetSmsInfo,
  adminSendCouponToLoyalCustomers,
  adminSendSingleMessage,
} from "../AdminControllers/AdminSmsController";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
const router = Router();

router.get("/get-all", TokenVerify, AdminVerify, adminGetSmsInfo);
router.get("/get-sms-list", TokenVerify, AdminVerify, adminGetAllSmsHistory);
router.post(
  "/send-single-message",
  TokenVerify,
  AdminVerify,
  adminSendSingleMessage
);
router.post(
  "/send-coupon-to-loyal-customers",
  // TokenVerify,
  // AdminVerify,
  adminSendCouponToLoyalCustomers,
);

export default router;
