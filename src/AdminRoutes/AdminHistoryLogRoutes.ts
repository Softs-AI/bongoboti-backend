import { Router } from "express";
import { adminGetAllHistory } from "../AdminControllers/AdminHistoryController";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
const router = Router();

router.get("/get-all", TokenVerify, AdminVerify, adminGetAllHistory);

export default router;
