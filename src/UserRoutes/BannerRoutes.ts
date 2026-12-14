import { Router } from "express";
import { getAllBanners } from "../Controllers/BannerControllers";
const router = Router();

router.get("/get-all", getAllBanners);

export default router;
