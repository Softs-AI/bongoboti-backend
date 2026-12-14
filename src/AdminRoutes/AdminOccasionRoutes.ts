import { Router } from "express";
import {
  addNewOccasion,
  adminDeleteOccasion,
  adminUpdateSingleOccasion,
  getAllOccasions,
  getSingleOccasion,
} from "../AdminControllers/AdminOccasionControllers";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
const router = Router();

router.get("/get-all", getAllOccasions);
router.get("/get-single/:occasionId", getSingleOccasion);
router.post("/add-new", TokenVerify, AdminVerify, addNewOccasion);
router.patch(
  "/update/:occasionId",
  TokenVerify,
  AdminVerify,
  adminUpdateSingleOccasion
);
router.delete(
  "/delete/:occasionId",
  TokenVerify,
  AdminVerify,
  adminDeleteOccasion
);

export default router;
