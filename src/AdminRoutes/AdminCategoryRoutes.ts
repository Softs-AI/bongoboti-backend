import { Router } from "express";
import {
  addNewCategory,
  adminDeleteCategory,
  adminUpdateSingleCategory,
} from "../AdminControllers/AdminCategoriesController";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
import { getAllCategories } from "./CategoryControllers";
const router = Router();

router.get("/get-all", getAllCategories);
router.post("/add-new", TokenVerify, AdminVerify, addNewCategory);
router.patch(
  "/update/:categoryId",
  TokenVerify,
  AdminVerify,
  adminUpdateSingleCategory
);
router.delete(
  "/delete/:categoryId",
  TokenVerify,
  AdminVerify,
  adminDeleteCategory
);

export default router;
