import { Router } from "express";
import {
  answerAssistantAction,
  chatWithAssistant,
  clearAssistantSession,
  getAssistantOverview,
  getAssistantSession,
  listAssistantThreads,
  openAssistantThread,
  startNewAssistantThread,
} from "../AdminControllers/AssistantController";
import {
  chooseAssistantModel,
  getAssistantSettings,
  listAssistantModels,
  removeAssistantSettings,
  saveAssistantSettings,
  setAssistantBudget,
  testAssistantConnection,
  chooseSoftAi,
  listSoftAiModels,
  removeSoftAi,
} from "../AdminControllers/AssistantSettingsController";
import {
  forgetAssistantMemory,
  getAssistantPersonal,
  saveAssistantPersonal,
} from "../AdminControllers/AssistantPersonalController";
import { getAssistantUsage } from "../AdminControllers/AssistantUsageController";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";

const router = Router();

router.post("/chat", TokenVerify, AdminVerify, chatWithAssistant);
router.post("/actions/:actionId", TokenVerify, AdminVerify, answerAssistantAction);
router.get("/session", TokenVerify, AdminVerify, getAssistantSession);
router.get("/overview", TokenVerify, AdminVerify, getAssistantOverview);
router.delete("/session", TokenVerify, AdminVerify, clearAssistantSession);
router.get("/threads", TokenVerify, AdminVerify, listAssistantThreads);
router.post("/threads/new", TokenVerify, AdminVerify, startNewAssistantThread);
router.post("/threads/:threadId/open", TokenVerify, AdminVerify, openAssistantThread);
router.get("/settings", TokenVerify, AdminVerify, getAssistantSettings);
router.put("/settings", TokenVerify, AdminVerify, saveAssistantSettings);
router.get("/settings/models", TokenVerify, AdminVerify, listAssistantModels);
router.put("/settings/model", TokenVerify, AdminVerify, chooseAssistantModel);
router.post("/settings/soft/models", TokenVerify, AdminVerify, listSoftAiModels);
router.put("/settings/soft", TokenVerify, AdminVerify, chooseSoftAi);
router.delete("/settings/soft", TokenVerify, AdminVerify, removeSoftAi);
router.post("/settings/test", TokenVerify, AdminVerify, testAssistantConnection);
router.put("/settings/budget", TokenVerify, AdminVerify, setAssistantBudget);
router.get("/personal", TokenVerify, AdminVerify, getAssistantPersonal);
router.put("/personal", TokenVerify, AdminVerify, saveAssistantPersonal);
router.post("/personal/forget", TokenVerify, AdminVerify, forgetAssistantMemory);
router.get("/usage", TokenVerify, AdminVerify, getAssistantUsage);
router.delete("/settings", TokenVerify, AdminVerify, removeAssistantSettings);

export default router;
