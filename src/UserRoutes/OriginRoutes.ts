import { Router } from "express";
import {
  adminGetAllOrigin,
  getSingleOriginDetailsBySlug,
} from "../AdminControllers/AdminOriginController";
const router = Router();

router.get("/get-all", adminGetAllOrigin);
router.get("/single/:slug", getSingleOriginDetailsBySlug);

export default router;
