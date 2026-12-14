import { Router } from "express";
import {
  getAllAdminSessions,
  getMyAdminSessions,
  logoutAdminSession,
  terminateAdminSession,
} from "../AdminControllers/AdminSessionController";
import AdminVerify from "../Middleware/adminVerify";
import SuperAdminVerify from "../Middleware/superAdminVerify";
import TokenVerify from "../Middleware/TokenVerify";

const router = Router();

router.get("/", TokenVerify, SuperAdminVerify, getAllAdminSessions);
router.get("/me", TokenVerify, AdminVerify, getMyAdminSessions);
router.post("/logout", TokenVerify, AdminVerify, logoutAdminSession);
router.delete(
  "/:sessionId",
  TokenVerify,
  AdminVerify,
  terminateAdminSession
);

export default router;
