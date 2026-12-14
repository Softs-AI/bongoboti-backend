import { Router } from "express";
import {
  adminGetNotificationDetails,
  adminGetNotifications,
  adminGetUnreadNotificationCount,
  adminMarkAllNotificationsRead,
  adminMarkNotificationRead,
  adminMarkNotificationUnread,
} from "../AdminControllers/AdminNotificationController";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
const router = Router();

router.get("/", TokenVerify, AdminVerify, adminGetNotifications);
router.get("/unread-count", TokenVerify, AdminVerify, adminGetUnreadNotificationCount);
router.patch("/read-all", TokenVerify, AdminVerify, adminMarkAllNotificationsRead);
router.get("/:id", TokenVerify, AdminVerify, adminGetNotificationDetails);
router.patch("/:id/read", TokenVerify, AdminVerify, adminMarkNotificationRead);
router.patch("/:id/unread", TokenVerify, AdminVerify, adminMarkNotificationUnread);

export default router;
