import { Router } from "express";
import {
  addOptOut,
  automationRolesOnly,
  createRule,
  deleteRule,
  listOptOuts,
  listRules,
  listRuns,
  previewRule,
  removeOptOut,
  switchRule,
  updateRule,
  validRuleId,
} from "../AdminControllers/AdminAutomationController";
import AdminVerify from "../Middleware/adminVerify";
import TokenVerify from "../Middleware/TokenVerify";

const router = Router();
const staff = [TokenVerify, AdminVerify, automationRolesOnly];

router.get("/runs", staff, listRuns);
router.get("/opt-outs", staff, listOptOuts);
router.post("/opt-outs", staff, addOptOut);
router.delete("/opt-outs/:id", staff, validRuleId, removeOptOut);
router.post("/preview", staff, previewRule);
router.get("/", staff, listRules);
router.post("/", staff, createRule);
router.put("/:id", staff, validRuleId, updateRule);
router.patch("/:id", staff, validRuleId, switchRule);
router.delete("/:id", staff, validRuleId, deleteRule);

export default router;
