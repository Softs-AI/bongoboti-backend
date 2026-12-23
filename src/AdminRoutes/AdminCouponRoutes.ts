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

router.get("/orders", TokenVerify, getAllCouponOrders);
router.get("/get-all", TokenVerify, getAllCoupons);
router.post("/add-new", TokenVerify, addNewCoupon);
router.get("/single/:couponCode", TokenVerify, getSingleCouponDetailsByCode);
router.patch(
  "/update/:couponId",
  TokenVerify,
  AdminVerify,
  adminUpdateSingleCoupon
);
router.delete("/delete/:couponId", TokenVerify, AdminVerify, adminDeleteCoupon);

export default router;
