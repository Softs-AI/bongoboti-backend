import { Router } from "express";
import { getLandingPageSingleProductDetailsBySlug } from "../Controllers/LandingPageProductController";
const router = Router();

router.get("/single/:slug", getLandingPageSingleProductDetailsBySlug);

export default router;
