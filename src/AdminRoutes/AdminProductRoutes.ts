import { Router } from "express";
import {
  addNewProduct,
  generateVariants,
  adminBulkUpdateProductSerial,
  adminDeleteProduct,
  adminUpdateSingleProduct,
  getAdminProductComparisonReport,
  getAdminProductList,
  getAdminProductOverview,
  getAdminProductListForExport,
  getAdminSingleProductDetails,
} from "../AdminControllers/AdminProductController";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
const router = Router();

router.post("/add-new", TokenVerify, AdminVerify, addNewProduct);
router.post(
  "/generate-variants/:productId",
  TokenVerify,
  AdminVerify,
  generateVariants
);
router.get("/get-all", TokenVerify, AdminVerify, getAdminProductList);
router.get("/overview", TokenVerify, AdminVerify, getAdminProductOverview);
router.get(
  "/get-all-for-export",
  TokenVerify,
  AdminVerify,
  getAdminProductListForExport
);
router.get(
  "/single/:productId",
  TokenVerify,
  AdminVerify,
  getAdminSingleProductDetails
);
router.patch(
  "/update/:productId",
  TokenVerify,
  AdminVerify,
  adminUpdateSingleProduct
);
router.patch(
  "/bulk-update-serial",
  TokenVerify,
  AdminVerify,
  adminBulkUpdateProductSerial
);
router.delete(
  "/delete/:productId",
  TokenVerify,
  AdminVerify,
  adminDeleteProduct
);
router.get(
  "/comparison-report",
  TokenVerify,
  AdminVerify,
  getAdminProductComparisonReport,
);

export default router;
