import { Router } from "express";
import {
  getOfferSettings,
  updateOfferSettings,
} from "../AdminControllers/OfferSettingsController";
import {
  getAdminShopSettings,
  updateShopSettings,
} from "../AdminControllers/ShopSettingsController";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
const router = Router();

router.get("/get-all", TokenVerify, AdminVerify, getAdminShopSettings);
router.put("/update", TokenVerify, AdminVerify, updateShopSettings);
router.get("/offers", TokenVerify, AdminVerify, getOfferSettings);
router.put("/offers", TokenVerify, AdminVerify, updateOfferSettings);

export default router;
