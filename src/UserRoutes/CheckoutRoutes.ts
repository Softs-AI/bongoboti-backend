import { Router } from "express";
import TokenVerify from "../Middleware/TokenVerify";
import {
  addNewProductInCheckout,
  getCheckoutListByUserId,
} from "../Controllers/CheckoutController";
const router = Router();

router.post("/add-new", TokenVerify, addNewProductInCheckout);
router.get("/get-all", TokenVerify, getCheckoutListByUserId);

export default router;
