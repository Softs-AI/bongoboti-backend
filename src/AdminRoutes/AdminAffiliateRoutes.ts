import { Router } from "express";
import {
  createAffiliatePaymentRequest,
  getAffiliateDashboardAnalytics,
  getAffiliatePaymentRequests,
  getAffiliateSinglePaymentRequestDetails,
  getAllAffiliateUser,
  updateAffiliatePaymentRequestStatus,
} from "../AdminControllers/AdminAffiliateControllers";
import TokenVerify from "../Middleware/TokenVerify";
const router = Router();

router.get("/get-all-users", TokenVerify, getAllAffiliateUser);
router.get("/user/:id", TokenVerify, getAffiliateDashboardAnalytics);
router.get("/affiliate-dashboard", TokenVerify, getAffiliateDashboardAnalytics);
router.get("/payment-requests", TokenVerify, getAffiliatePaymentRequests);
router.get(
  "/payment-request/:id",
  TokenVerify,
  getAffiliateSinglePaymentRequestDetails
);
router.post("/request-payment", TokenVerify, createAffiliatePaymentRequest);
router.patch(
  "/payment-requests/:id",
  TokenVerify,
  updateAffiliatePaymentRequestStatus
);

export default router;
