import { Router } from "express";
import {
  getAdminList,
  getLoggedInAdminDetails,
  getSingleUserDetailsByEmail,
  makeNewAdmin,
  verifyAdminUser,
} from "../AdminControllers/AdminAuthController";
import {
  resetAdminPassword,
  sendAdminResetCode,
} from "../AdminControllers/AdminPasswordResetController";
import AdminVerify from "../Middleware/adminVerify";
import TokenVerify from "../Middleware/TokenVerify";
import SuperAdminVerify from "../Middleware/superAdminVerify";
const router = Router();

router.post("/verify-admin", verifyAdminUser);
router.post("/forgot-password/send-otp", sendAdminResetCode);
router.post("/forgot-password/reset", resetAdminPassword);
router.get("/get-all", TokenVerify, AdminVerify, getAdminList);
router.get("/get-details", TokenVerify, AdminVerify, getLoggedInAdminDetails);
router.get(
  "/users/:email",
  TokenVerify,
  AdminVerify,
  getSingleUserDetailsByEmail
);
router.post("/update-user-role", TokenVerify, SuperAdminVerify, makeNewAdmin);

export default router;
