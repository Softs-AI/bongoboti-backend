import { Router } from "express";
import {
  getMyWallet,
  getMyWalletHistory,
  validateReferralCode,
} from "../Controllers/WalletController";
import TokenVerify from "../Middleware/TokenVerify";
const router = Router();

router.get("/", TokenVerify, getMyWallet);
router.get("/history", TokenVerify, getMyWalletHistory);
router.get("/referral/validate/:code", validateReferralCode);

export default router;
