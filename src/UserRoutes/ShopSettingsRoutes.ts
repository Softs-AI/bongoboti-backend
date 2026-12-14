import { Router } from "express";
import { getActiveOfferSettings } from "../AdminControllers/OfferSettingsController";
import { getShopSettings } from "../AdminControllers/ShopSettingsController";

const router = Router();

router.get("/get-all", getShopSettings);
router.get("/active-offers", getActiveOfferSettings);

export default router;
