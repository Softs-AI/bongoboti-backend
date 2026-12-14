import { Router } from "express";
import {
  addNewFabric,
  adminDeleteFabric,
  adminUpdateSingleFabric,
  getAllFabrics,
  getSingleFabric,
} from "../AdminControllers/AdminFabricControllers";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
const router = Router();

router.get("/get-all", getAllFabrics);
router.get("/get-single/:fabricId", getSingleFabric);
router.post("/add-new", TokenVerify, AdminVerify, addNewFabric);
router.patch(
  "/update/:fabricId",
  TokenVerify,
  AdminVerify,
  adminUpdateSingleFabric
);
router.delete(
  "/delete/:fabricId",
  TokenVerify,
  AdminVerify,
  adminDeleteFabric
);

export default router;
