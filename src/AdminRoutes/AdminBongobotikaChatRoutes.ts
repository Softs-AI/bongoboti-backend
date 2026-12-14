import { Router } from "express";
import {
  adminGetBongobotikaChatDetails,
  adminGetBongobotikaChatList,
  adminGetBongobotikaChatSummary,
} from "../AdminControllers/AdminBongobotikaChatController";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";

const router = Router();

router.get("/list", TokenVerify, AdminVerify, adminGetBongobotikaChatList);
router.get("/summary", TokenVerify, AdminVerify, adminGetBongobotikaChatSummary);
// Declared last so "list" and "summary" are not swallowed by :sessionId.
router.get("/:sessionId", TokenVerify, AdminVerify, adminGetBongobotikaChatDetails);

export default router;
