import { Router } from "express";
import {
  addNewProductType,
  adminDeleteProductType,
  adminUpdateSingleProductType,
  getAllProductTypes,
} from "../AdminControllers/AdminProductTypesController";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
const router = Router();

router.get("/get-all", TokenVerify, AdminVerify, getAllProductTypes);
router.post("/add-new", TokenVerify, AdminVerify, addNewProductType);
router.patch(
  "/update/:productTypeId",
  TokenVerify,
  AdminVerify,
  adminUpdateSingleProductType,
);
router.delete(
  "/delete/:productTypeId",
  TokenVerify,
  AdminVerify,
  adminDeleteProductType,
);

export default router;
