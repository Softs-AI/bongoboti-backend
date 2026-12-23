import { Router } from "express";
import {
  addNewBrand,
  adminDeleteDelete,
  adminUpdateSingleBrand,
} from "../AdminControllers/AdminBrandControllers";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
import { getAllBrands } from "../Controllers/BrandsController";
const router = Router();

router.get("/get-all", getAllBrands);
router.post("/add-new", TokenVerify, AdminVerify, addNewBrand);
router.patch(
  "/update/:brandId",
  TokenVerify,
  AdminVerify,
  adminUpdateSingleBrand
);
router.delete("/delete/:brandId", TokenVerify, AdminVerify, adminDeleteDelete);

export default router;
