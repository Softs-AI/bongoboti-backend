import { Router } from "express";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
import { getAdminOrderPaymentsList } from "../AdminControllers/AdminPaymentControllers";

const router = Router();

router.get("/get-all", TokenVerify, AdminVerify, getAdminOrderPaymentsList);

export default router;
