import { Router } from "express";
import {
  adminGetSearchQueriesList,
  adminGetSearchQuerySummary,
} from "../AdminControllers/AdminSearchQueryController";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";

const router = Router();

router.get("/list", TokenVerify, AdminVerify, adminGetSearchQueriesList);
router.get("/summary", TokenVerify, AdminVerify, adminGetSearchQuerySummary);

export default router;
