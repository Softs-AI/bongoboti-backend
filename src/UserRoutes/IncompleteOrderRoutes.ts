import { Router } from "express";
import {
  createOrUpdateIncompleteOrder,
  deleteIncompleteOrdersByPhoneNumber,
} from "../AdminControllers/IncompleteOrdersControllers";
const router = Router();

router.post("/add-new", createOrUpdateIncompleteOrder);
router.delete("/delete-by-phone-number", deleteIncompleteOrdersByPhoneNumber);

export default router;
