import express, { Router } from "express";
import {
  getAiResults,
  getConversation,
  getMessengerReport,
  getMessengerSettings,
  inboxRolesOnly,
  keepUser,
  listConversations,
  markConversationRead,
  replyToConversation,
  reportRolesOnly,
  saveMessengerSettings,
  sendFileToConversation,
  testAlertEmail,
  testMessengerSettings,
  updateConversation,
  validConversationId,
} from "../AdminControllers/AdminMessengerController";
import AdminVerify from "../Middleware/adminVerify";
import SuperAdminVerify from "../Middleware/superAdminVerify";
import TokenVerify from "../Middleware/TokenVerify";

const router = Router();
const staff = [TokenVerify, AdminVerify, inboxRolesOnly];
const one = [...staff, validConversationId];

router.get("/results", staff, getAiResults);
router.get("/report", TokenVerify, AdminVerify, reportRolesOnly, getMessengerReport);
router.get("/conversations", staff, listConversations);
router.get("/conversations/:id/messages", one, getConversation);
router.post("/conversations/:id/reply", one, replyToConversation);
router.post(
  "/conversations/:id/file",
  one,
  keepUser,
  // Meta takes pictures up to 8 MB.
  express.raw({ type: ["image/jpeg", "image/png", "audio/wav"], limit: "8mb" }),
  sendFileToConversation,
);
router.post("/conversations/:id/read", one, markConversationRead);
router.patch("/conversations/:id", one, updateConversation);

router.get("/settings", TokenVerify, SuperAdminVerify, getMessengerSettings);
router.put("/settings", TokenVerify, SuperAdminVerify, saveMessengerSettings);
router.post("/settings/test-email", TokenVerify, SuperAdminVerify, testAlertEmail);
router.post("/settings/test", TokenVerify, SuperAdminVerify, testMessengerSettings);

export default router;
