import { Router } from "express";
import {
  addShopLocation,
  deleteShopLocation,
  getAllShopLocations,
  updateShopLocation,
} from "../AdminControllers/ShopLocationController";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
const router = Router();

router.get("/get-all", TokenVerify, AdminVerify, getAllShopLocations);
router.post("/add-new", TokenVerify, AdminVerify, addShopLocation);
router.patch("/update/:id", TokenVerify, AdminVerify, updateShopLocation);
router.delete("/delete/:id", TokenVerify, AdminVerify, deleteShopLocation);

export default router;
