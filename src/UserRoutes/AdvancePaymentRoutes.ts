import { Router } from "express";
import { submitAdvancePayment } from "../Controllers/AdvancePaymentController";

const router = Router();

// Public: guests place most orders here and have no token to send. The order id
// is the shared secret, and nothing submitted is trusted until an admin
// confirms it against the real bKash/Nagad statement.
router.post("/submit", submitAdvancePayment);

export default router;
