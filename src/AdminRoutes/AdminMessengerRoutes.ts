import { Router } from "express";
import {
  getConversation,
  getMessengerSettings,
  inboxRolesOnly,
  listConversations,
  markConversationRead,
  replyToConversation,
  saveMessengerSettings,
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

router.get("/conversations", staff, listConversations);
router.get("/conversations/:id/messages", one, getConversation);
router.post("/conversations/:id/reply", one, replyToConversation);
router.post("/conversations/:id/read", one, markConversationRead);
router.patch("/conversations/:id", one, updateConversation);

router.get("/settings", TokenVerify, SuperAdminVerify, getMessengerSettings);
router.put("/settings", TokenVerify, SuperAdminVerify, saveMessengerSettings);
router.post("/settings/test", TokenVerify, SuperAdminVerify, testMessengerSettings);

export default router;
