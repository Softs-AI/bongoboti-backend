// routes/returnRefundRouter.ts
import express from "express";
import {
  addNewReview,
  approveOrRejectReview,
  deleteReview,
  getAllReviews,
} from "../AdminControllers/AdminReviewController";
import AdminVerify from "../Middleware/adminVerify";
import TokenVerify from "../Middleware/TokenVerify";

const router = express.Router();

router.post("/add-new", TokenVerify, AdminVerify, addNewReview);
router.get("/get-all", TokenVerify, AdminVerify, getAllReviews);
router.put(
  "/approve/:reviewId",
  TokenVerify,
  AdminVerify,
  approveOrRejectReview
);
router.delete("/delete/:reviewId", TokenVerify, AdminVerify, deleteReview);

export default router;
