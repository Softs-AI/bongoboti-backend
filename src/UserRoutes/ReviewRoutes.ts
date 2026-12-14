import { Router } from "express";
import {
  addNewReviewFromStorefront,
  getAllReviewsForClient,
  getSingleReviewDetailsForClient,
} from "../AdminControllers/AdminReviewController";
const router = Router();

router.get("/get-all", getAllReviewsForClient);
router.get("/single/:slug", getSingleReviewDetailsForClient);
router.post("/add-new", addNewReviewFromStorefront);

export default router;
