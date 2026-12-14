// routes/termsRouter.ts
import express from "express";
import {
  getUnsuccessCart,
  getUnsuccessCheckoutList,
  getUnsuccessWishlist,
} from "../AdminControllers/AdminUnsuccessItemsController";

const router = express.Router();

// Route to get the Terms & Conditions
router.get("/get-all-cart", getUnsuccessCart);
router.get("/get-all-wishlist", getUnsuccessWishlist);
router.get("/get-all-checkout", getUnsuccessCheckoutList);

export default router;
