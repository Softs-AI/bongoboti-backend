import { RequestHandler, Router } from "express";
import {
  createAffiliatePaymentRequest,
  getAffiliateDashboardAnalytics,
  getAffiliatePaymentRequests,
  getAffiliateSinglePaymentRequestDetails,
  getAffiliateUserDetails,
  getAllAffiliateUser,
  updateAffiliatePaymentRequestStatus,
} from "../AdminControllers/AdminAffiliateControllers";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
import SuperAdminVerify from "../Middleware/superAdminVerify";
import { canManageAffiliates } from "../Utils/AffiliateUtils";
const router = Router();

// Every affiliate's figures are for super admins and admins only.
const AffiliateManagerVerify: RequestHandler = (req, res, next) =>
  canManageAffiliates(req.body.user)
    ? next()
    : res.status(403).json({ message: "You can only see your own figures" });

router.get(
  "/get-all-users",
  TokenVerify,
  AdminVerify,
  AffiliateManagerVerify,
  getAllAffiliateUser
);
router.get(
  "/user/:id",
  TokenVerify,
  AdminVerify,
  AffiliateManagerVerify,
  getAffiliateUserDetails
);
router.get(
  "/affiliate-dashboard",
  TokenVerify,
  AdminVerify,
  getAffiliateDashboardAnalytics
);
router.get(
  "/payment-requests",
  TokenVerify,
  AdminVerify,
  getAffiliatePaymentRequests
);
router.get(
  "/payment-request/:id",
  TokenVerify,
  AdminVerify,
  getAffiliateSinglePaymentRequestDetails
);
router.post(
  "/request-payment",
  TokenVerify,
  AdminVerify,
  createAffiliatePaymentRequest
);
// Marks money as paid out, so only a super admin can do it.
router.patch(
  "/payment-requests/:id",
  TokenVerify,
  SuperAdminVerify,
  updateAffiliatePaymentRequestStatus
);

export default router;
