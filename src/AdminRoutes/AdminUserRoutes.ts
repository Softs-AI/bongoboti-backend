import { Router } from "express";
import {
  getAdminList,
  getLoggedInAdminDetails,
  getSingleUserDetailsByEmail,
  makeNewAdmin,
  verifyAdminUser,
} from "../AdminControllers/AdminAuthController";
import AdminVerify from "../Middleware/adminVerify";
import TokenVerify from "../Middleware/TokenVerify";
import SuperAdminVerify from "../Middleware/superAdminVerify";
const router = Router();

router.post("/verify-admin", verifyAdminUser);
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
