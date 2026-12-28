import { Router } from "express";
import { getAllCouponOrders } from "../AdminControllers/AdminAffiliateControllers";
import {
  addNewCoupon,
  adminDeleteCoupon,
  adminUpdateSingleCoupon,
  getAllCoupons,
  getSingleCouponDetailsByCode,
} from "../AdminControllers/AdminCouponController";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
const router = Router();

router.get("/orders", TokenVerify, AdminVerify, getAllCouponOrders);
router.get("/get-all", TokenVerify, AdminVerify, getAllCoupons);
router.post("/add-new", TokenVerify, AdminVerify, addNewCoupon);
router.get("/single/:couponCode", TokenVerify, AdminVerify, getSingleCouponDetailsByCode);
router.patch(
  "/update/:couponId",
  TokenVerify,
  AdminVerify,
  adminUpdateSingleCoupon
);
router.delete("/delete/:couponId", TokenVerify, AdminVerify, adminDeleteCoupon);

export default router;
