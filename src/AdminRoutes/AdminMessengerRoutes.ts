import express, { Router } from "express";
import {
  allowLateUpdates,
  getAiResults,
  getConversation,
  getCustomerOrders,
  getMessengerReport,
  getMessengerSettings,
  getTimeline,
  inboxRolesOnly,
  keepUser,
  listConversations,
  markConversationRead,
  replyToConversation,
  reportRolesOnly,
  saveMessengerSettings,
  addNote,
  deleteNote,
  getInboxTeam,
  sendFileToConversation,
  sendOrderUpdate,
  testAlertEmail,
  testMessengerSettings,
  updateConversation,
  validConversationId,
} from "../AdminControllers/AdminMessengerController";
import {
  getKnowledge,
  knowledgeRolesOnly,
  listKnowledge,
  saveKnowledge,
  uploadKnowledgePhoto,
  validProductId,
} from "../AdminControllers/AdminProductKnowledgeController";
import AdminVerify from "../Middleware/adminVerify";
import SuperAdminVerify from "../Middleware/superAdminVerify";
import TokenVerify from "../Middleware/TokenVerify";

const router = Router();
const staff = [TokenVerify, AdminVerify, inboxRolesOnly];
const one = [...staff, validConversationId];

router.get("/results", staff, getAiResults);
router.get("/report", TokenVerify, AdminVerify, reportRolesOnly, getMessengerReport);
router.get("/team", staff, getInboxTeam);
router.get("/conversations", staff, listConversations);
router.get("/conversations/:id/messages", one, getConversation);
router.get("/conversations/:id/timeline", one, getTimeline);
router.get("/conversations/:id/orders", one, getCustomerOrders);
router.post("/conversations/:id/reply", one, replyToConversation);
router.post(
  "/conversations/:id/file",
  one,
  keepUser,
  // Meta takes pictures up to 8 MB.
  express.raw({ type: ["image/jpeg", "image/png", "audio/wav"], limit: "8mb" }),
  sendFileToConversation,
);
router.post("/conversations/:id/order-update", one, sendOrderUpdate);
router.post("/conversations/:id/notes", one, addNote);
router.delete("/conversations/:id/notes/:noteId", one, deleteNote);
router.post("/conversations/:id/read", one, markConversationRead);
router.patch("/conversations/:id", one, updateConversation);

const knowledge = [TokenVerify, AdminVerify, knowledgeRolesOnly];
router.get("/knowledge", knowledge, listKnowledge);
router.post("/knowledge/photo", knowledge, express.raw({ type: ["image/jpeg", "image/png"], limit: "8mb" }), uploadKnowledgePhoto);
router.get("/knowledge/:productId", knowledge, validProductId, getKnowledge);
router.put("/knowledge/:productId", knowledge, validProductId, saveKnowledge);

router.get("/settings", TokenVerify, SuperAdminVerify, getMessengerSettings);
router.put("/settings", TokenVerify, SuperAdminVerify, saveMessengerSettings);
router.post("/settings/test-email", TokenVerify, SuperAdminVerify, testAlertEmail);
router.post("/settings/late-updates", TokenVerify, SuperAdminVerify, allowLateUpdates);
router.post("/settings/test", TokenVerify, SuperAdminVerify, testMessengerSettings);

export default router;
