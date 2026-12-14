import { Router } from "express";
import TokenVerify from "../Middleware/TokenVerify";
import {
  addNewProductInCart,
  deleteAllFromCart,
  deleteItemFromCart,
  getCartByUserId,
} from "../Controllers/CartControllers";
const router = Router();

router.post("/add-new", TokenVerify, addNewProductInCart);
router.get("/get-all", TokenVerify, getCartByUserId);
router.delete("/delete-all", TokenVerify, deleteAllFromCart);
router.delete("/delete/:productId", TokenVerify, deleteItemFromCart);

export default router;
