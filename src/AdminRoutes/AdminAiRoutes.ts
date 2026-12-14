import { Router } from "express";
import { adminAiChat } from "../AdminControllers/AdminAiController";
import AdminVerify from "../Middleware/adminVerify";
import TokenVerify from "../Middleware/TokenVerify";

const router = Router();

router.post("/chat", TokenVerify, AdminVerify, adminAiChat);

export default router;
