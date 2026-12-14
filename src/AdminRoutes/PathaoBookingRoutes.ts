import { Router } from "express";
import {
  addNewOrderInPathao,
  addressParser,
  courierHistoryCheck,
  generatePathaoTokens,
  getPathaoAreas,
  getPathaoCities,
  getPathaoOrderStatus,
  getPathaoZones,
  phoneNumberCheck,
  syncOrderWithPathao,
} from "../AdminControllers/PathaoBookingApis";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
const router = Router();

router.get("/getTokens", TokenVerify, AdminVerify, generatePathaoTokens);
router.post("/getPathaoCities", TokenVerify, AdminVerify, getPathaoCities);
router.post("/getPathaoZones", TokenVerify, AdminVerify, getPathaoZones);
router.post("/getPathaoAreas", TokenVerify, AdminVerify, getPathaoAreas);
router.post(
  "/addNewOrderInPathao",
  TokenVerify,
  AdminVerify,
  addNewOrderInPathao
);
router.post("/fraud-check", TokenVerify, AdminVerify, phoneNumberCheck);
router.post("/address-parse", TokenVerify, AdminVerify, addressParser);
router.post("/order-status", TokenVerify, AdminVerify, getPathaoOrderStatus);
router.post("/sync-orders", TokenVerify, AdminVerify, syncOrderWithPathao);
router.post(
  "/all-courier-check",
  TokenVerify,
  AdminVerify,
  courierHistoryCheck
);

export default router;
