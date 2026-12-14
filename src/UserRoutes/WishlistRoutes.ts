import { Router } from "express";
import {
  addNewProductInWishlist,
  deleteItemFromWishlist,
  getWishlistByUserId,
} from "../Controllers/WishlistControllers";
import TokenVerify from "../Middleware/TokenVerify";
const router = Router();

router.post("/add-new", TokenVerify, addNewProductInWishlist);
router.get("/get-all", TokenVerify, getWishlistByUserId);
router.delete("/delete/:productId", TokenVerify, deleteItemFromWishlist);

export default router;
