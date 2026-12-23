// routes/termsRouter.ts
import express from "express";
import {
  getUnsuccessCart,
  getUnsuccessCheckoutList,
  getUnsuccessWishlist,
} from "../AdminControllers/AdminUnsuccessItemsController";

import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
const router = express.Router();

// Route to get the Terms & Conditions
router.get("/get-all-cart", TokenVerify, AdminVerify, getUnsuccessCart);
router.get("/get-all-wishlist", TokenVerify, AdminVerify, getUnsuccessWishlist);
router.get("/get-all-checkout", TokenVerify, AdminVerify, getUnsuccessCheckoutList);

export default router;
