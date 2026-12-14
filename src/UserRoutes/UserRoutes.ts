import { Router } from "express";
import {
  addNewUser,
  changeMyPassword,
  googleAuth,
  getSingleUserDashboardData,
  getSingleUserDetails,
  getSingleUserHeaderDetails,
  sendOTP,
  updateUserInfo,
  verifyOTP,
  verifyUser,
} from "../Controllers/UserControllers";
import TokenVerify from "../Middleware/TokenVerify";
const router = Router();

router.post("/add-new", addNewUser);
router.post("/verify-user", verifyUser);
router.post("/google-auth", googleAuth);
router.post("/forgot-password/send-otp", sendOTP);
router.post("/forgot-password/verify-otp", verifyOTP);
router.get("/get-details", TokenVerify, getSingleUserDetails);
router.get("/dashboard", TokenVerify, getSingleUserDashboardData);
router.get("/get-header", TokenVerify, getSingleUserHeaderDetails);
router.patch("/update-details", TokenVerify, updateUserInfo);
router.patch("/update-password", TokenVerify, changeMyPassword);

export default router;
