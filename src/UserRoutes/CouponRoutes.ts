import { Router } from "express";
import { getSingleCouponDetailsByCode } from "../AdminControllers/AdminCouponController";
const router = Router();

router.get("/single/:couponCode", getSingleCouponDetailsByCode);

export default router;
