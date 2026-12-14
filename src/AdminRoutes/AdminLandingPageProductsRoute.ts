import { Router } from "express";
import {
  addNewLandingPageProduct,
  adminDeleteLandingPage,
  adminUpdateSingleProductOfLandingPage,
  getAdminLandingPageProductList,
} from "../AdminControllers/AdminLandingPageProductController";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
const router = Router();

router.post("/add-new", TokenVerify, AdminVerify, addNewLandingPageProduct);
router.get(
  "/get-all",
  TokenVerify,
  AdminVerify,
  getAdminLandingPageProductList
);
router.patch(
  "/update/:productId",
  TokenVerify,
  AdminVerify,
  adminUpdateSingleProductOfLandingPage
);
/* router.get(
  "/single/:productId",
  TokenVerify,
  AdminVerify,
  getAdminSingleProductDetails
); */

router.delete(
  "/delete/:productId",
  TokenVerify,
  AdminVerify,
  adminDeleteLandingPage,
);

export default router;
