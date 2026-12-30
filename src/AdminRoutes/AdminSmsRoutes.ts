import { Router } from "express";
import {
  adminGetAllSmsHistory,
  adminGetSmsInfo,
  adminGetSmsSettings,
  adminSendCouponToLoyalCustomers,
  adminSendSingleMessage,
  adminUpdateSmsSettings,
} from "../AdminControllers/AdminSmsController";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
import SuperAdminVerify from "../Middleware/superAdminVerify";
const router = Router();

router.get("/settings", TokenVerify, SuperAdminVerify, adminGetSmsSettings);
router.put("/settings", TokenVerify, SuperAdminVerify, adminUpdateSmsSettings);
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
  TokenVerify,
  AdminVerify,
  adminSendCouponToLoyalCustomers,
);

export default router;
