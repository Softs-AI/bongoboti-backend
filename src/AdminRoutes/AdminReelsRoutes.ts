import { Router } from "express";
import {
  addNewReel,
  adminDeleteReel,
  adminReorderReels,
  adminUpdateSingleReel,
  getAllReels,
} from "../AdminControllers/AdminReelsController";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
const router = Router();

router.get("/get-all", TokenVerify, AdminVerify, getAllReels);
router.post("/add-new", TokenVerify, AdminVerify, addNewReel);
router.post("/reorder", TokenVerify, AdminVerify, adminReorderReels);
router.patch(
  "/update/:reelId",
  TokenVerify,
  AdminVerify,
  adminUpdateSingleReel,
);
router.delete("/delete/:reelId", TokenVerify, AdminVerify, adminDeleteReel);

export default router;
