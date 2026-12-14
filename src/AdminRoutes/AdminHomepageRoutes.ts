import { Router } from "express";
import {
  addNewHomepage,
  adminDeleteHomepage,
  adminGetAllHomepage,
  adminGetSingleHomepage,
  adminReorderHomepages,
  adminUpdateSingleHomepage,
} from "../AdminControllers/AdminHomePageController";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
const router = Router();

router.get("/get-all", TokenVerify, AdminVerify, adminGetAllHomepage);
router.get("/single/:id", TokenVerify, AdminVerify, adminGetSingleHomepage);
router.post("/add-new", TokenVerify, AdminVerify, addNewHomepage);
router.post("/reorder", TokenVerify, AdminVerify, adminReorderHomepages);
router.patch(
  "/update/:id",
  TokenVerify,
  AdminVerify,
  adminUpdateSingleHomepage,
);
router.delete("/delete/:id", TokenVerify, AdminVerify, adminDeleteHomepage);

export default router;
