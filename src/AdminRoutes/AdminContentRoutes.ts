import { Router } from "express";
import {
  getContentPage,
  updateContentPage,
  validContentPage,
} from "../AdminControllers/AdminContentController";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";

const router = Router();

router.get("/get-:page", TokenVerify, AdminVerify, validContentPage, getContentPage);
router.post("/update-:page", TokenVerify, AdminVerify, validContentPage, updateContentPage);

export default router;
