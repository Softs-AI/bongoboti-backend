import { Router } from "express";
import {
  deleteAdvancePayment,
  getAdvancePaymentsForAdmin,
  retryAdvancePaymentPosSync,
  reviewAdvancePayment,
} from "../AdminControllers/AdminAdvancePaymentController";
import AdminVerify from "../Middleware/adminVerify";
import TokenVerify from "../Middleware/TokenVerify";

const router = Router();

router.get("/get-all", TokenVerify, AdminVerify, getAdvancePaymentsForAdmin);
router.put("/review/:paymentId", TokenVerify, AdminVerify, reviewAdvancePayment);
router.post(
  "/sync-pos/:paymentId",
  TokenVerify,
  AdminVerify,
  retryAdvancePaymentPosSync,
);
router.delete(
  "/delete/:paymentId",
  TokenVerify,
  AdminVerify,
  deleteAdvancePayment,
);

export default router;
