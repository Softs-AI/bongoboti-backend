import { Router } from "express";
import {
  createNewOrderUnified,
  getOrderListByUserId,
  getSingleOrderDetailsById,
  getSingleOrderDetailsToTrack,
} from "../Controllers/OrderControllers";
import TokenVerify from "../Middleware/TokenVerify";
const router = Router();

router.post("/add-new", TokenVerify, createNewOrderUnified);
router.post("/add-new-without-user", createNewOrderUnified);
router.get("/get-all", TokenVerify, getOrderListByUserId);
router.get("/track", getSingleOrderDetailsToTrack);
router.get("/single/:orderId", getSingleOrderDetailsById);

export default router;
