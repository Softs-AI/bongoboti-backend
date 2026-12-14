import { Router } from "express";
import {
  addNewBanner,
  adminDeleteBanner,
  adminGetAllBanners,
} from "../AdminControllers/AdminBannerControllers";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
const router = Router();

router.get("/get-all", TokenVerify, AdminVerify, adminGetAllBanners);
router.post("/add-new", TokenVerify, AdminVerify, addNewBanner);
router.post("/delete", TokenVerify, AdminVerify, adminDeleteBanner);

export default router;
