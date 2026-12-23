import { Router } from "express";
import {
  adminAddNoteToIncompleteOrder,
  deleteIncompleteOrder,
  getIncompleteOrders,
  updateIncompleteOrderStatus,
} from "../AdminControllers/IncompleteOrdersControllers";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
const router = Router();

router.get("/get-all", TokenVerify, AdminVerify, getIncompleteOrders);
router.patch("/update/:_id", TokenVerify, AdminVerify, updateIncompleteOrderStatus);
router.delete("/delete/:_id", TokenVerify, AdminVerify, deleteIncompleteOrder);
router.patch(
  "/add/note/:orderId",
  TokenVerify,
  AdminVerify,
  adminAddNoteToIncompleteOrder,
);


export default router;
