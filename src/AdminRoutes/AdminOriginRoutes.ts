import { Router } from "express";
import {
  addNewOrigin,
  adminDeleteOrigin,
  adminGetAllOrigin,
  adminUpdateSingleOrigin,
  getSingleOriginDetailsBySlug,
} from "../AdminControllers/AdminOriginController";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
const router = Router();

router.get("/get-all", adminGetAllOrigin);
router.get("/single/:slug", getSingleOriginDetailsBySlug);
router.post("/add-new", addNewOrigin);
router.patch("/update/:id", adminUpdateSingleOrigin);
router.delete("/delete/:id", TokenVerify, AdminVerify, adminDeleteOrigin);

export default router;
