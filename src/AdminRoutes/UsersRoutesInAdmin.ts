import { Router } from "express";
import {
  adminGetSingleUserDetails,
  adminGetSingleUserDetailsByMobileNumber,
  adminGetSingleUserOrderDetails,
  adminGetUsersList,
  adminGetUsersStats,
  adminSuspendUser,
  adminSuspendUserIpAddress,
} from "../AdminControllers/AdminUsersControllers";
import TokenVerify from "../Middleware/TokenVerify";
import {
  adminAdjustUserWallet,
  adminGetUserWallet,
} from "../Controllers/WalletController";
import AdminVerify from "../Middleware/adminVerify";
import { adminGetCustomerProfile } from "../AdminControllers/AdminCustomerProfileController";
const router = Router();

router.get("/get-all", TokenVerify, AdminVerify, adminGetUsersList);
router.get("/stats", TokenVerify, AdminVerify, adminGetUsersStats);
router.get(
  "/single-user/:userId",
  TokenVerify,
  AdminVerify,
  adminGetSingleUserDetails
);
router.get(
  "/single-user-by-mobile/:mobileNumber",
  TokenVerify,
  AdminVerify,
  adminGetSingleUserDetailsByMobileNumber
);
router.get(
  "/single-user-orders/:userId",
  TokenVerify,
  AdminVerify,
  adminGetSingleUserOrderDetails
);
router.get(
  "/customer-profile/:userId",
  TokenVerify,
  AdminVerify,
  adminGetCustomerProfile
);
router.post("/suspend/:userId", TokenVerify, AdminVerify, adminSuspendUser);
router.post(
  "/ip-suspend/:userId",
  TokenVerify,
  AdminVerify,
  adminSuspendUserIpAddress
);

router.get("/wallet/:userId", TokenVerify, AdminVerify, adminGetUserWallet);
router.post(
  "/wallet/:userId/adjust",
  TokenVerify,
  AdminVerify,
  adminAdjustUserWallet
);

export default router;
