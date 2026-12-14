import { Router } from "express";
import {
  adminGetRealtimeTraffic,
  adminGetSystemHealth,
} from "../AdminControllers/SystemHealthController";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";

const router = Router();

router.get("/health", TokenVerify, AdminVerify, adminGetSystemHealth);
router.get(
  "/realtime-traffic",
  TokenVerify,
  AdminVerify,
  adminGetRealtimeTraffic
);

export default router;
