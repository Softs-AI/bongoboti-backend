import { Router } from "express";
import {
  addNewSubCategory,
  adminDeleteSubCategory,
  adminUpdateSingleSubCategory,
  getAllSubCategories,
} from "../AdminControllers/AdminSubCategoriesController";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
const router = Router();

router.get("/get-all", getAllSubCategories);
router.post("/add-new", TokenVerify, AdminVerify, addNewSubCategory);
router.patch("/update/:categoryId", TokenVerify, AdminVerify, adminUpdateSingleSubCategory);
router.delete(
  "/delete/:categoryId",
  TokenVerify,
  AdminVerify,
  adminDeleteSubCategory
);

export default router;
