import { Router } from "express";
import { callCustomer, getCallSettings, updateCallSettings } from "../AdminControllers/AdminCallController";
import { inboxRolesOnly } from "../AdminControllers/AdminMessengerController";
import AdminVerify from "../Middleware/adminVerify";
import SuperAdminVerify from "../Middleware/superAdminVerify";
import TokenVerify from "../Middleware/TokenVerify";

const router = Router();

router.get("/settings", TokenVerify, SuperAdminVerify, getCallSettings);
router.put("/settings", TokenVerify, SuperAdminVerify, updateCallSettings);
router.post("/order/:id", TokenVerify, AdminVerify, inboxRolesOnly, callCustomer);

export default router;
