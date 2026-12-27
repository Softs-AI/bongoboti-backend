import { Router } from "express";
import { callAboutOrder, callCustomer, getCallSettings, getRecentCalls, testCall, updateCallSettings } from "../AdminControllers/AdminCallController";
import { inboxRolesOnly } from "../AdminControllers/AdminMessengerController";
import AdminVerify from "../Middleware/adminVerify";
import SuperAdminVerify from "../Middleware/superAdminVerify";
import TokenVerify from "../Middleware/TokenVerify";

const router = Router();

router.get("/settings", TokenVerify, SuperAdminVerify, getCallSettings);
router.put("/settings", TokenVerify, SuperAdminVerify, updateCallSettings);
router.post("/test", TokenVerify, SuperAdminVerify, testCall);
router.get("/recent", TokenVerify, AdminVerify, inboxRolesOnly, getRecentCalls);
router.post("/order/:id", TokenVerify, AdminVerify, inboxRolesOnly, callCustomer);
router.post("/placed-order/:id", TokenVerify, AdminVerify, inboxRolesOnly, callAboutOrder);

export default router;
