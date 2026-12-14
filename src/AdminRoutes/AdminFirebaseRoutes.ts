import { Router } from "express";
import {
  registerDevice,
  sendNotificationToAllTest,
} from "../AdminControllers/AdminFirebaseController";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
const router = Router();

router.get("/send-message-to-all", sendNotificationToAllTest);
router.post("/register-device", TokenVerify, AdminVerify, registerDevice);

export default router;
