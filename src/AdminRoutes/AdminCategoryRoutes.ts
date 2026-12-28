import { RequestHandler, Router } from "express";
import {
  addNewCategory,
  adminDeleteCategory,
  adminUpdateSingleCategory,
} from "../AdminControllers/AdminCategoriesController";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
import Category from "../Models/CategoriesModel";
import { getAllCategories } from "./CategoryControllers";
const router = Router();

/** A manager runs the blog, so of the categories only the blog ones are theirs. */
const managersBlogOnly: RequestHandler = async (req, res, next) => {
  if (req.body?.user?.role !== "manager") return next();
  try {
    const { categoryId } = req.params;
    const saved = categoryId
      ? await Category.findOne({ id: categoryId }).select("categoryType").lean()
      : null;
    const types = [
      ...(categoryId ? [(saved as any)?.categoryType] : [req.body.categoryType]),
      ...(req.body.categoryType === undefined ? [] : [req.body.categoryType]),
    ];
    return types.every((type) => type === "blog")
      ? next()
      : res.status(403).json({ success: false, message: "You can only change blog categories" });
  } catch {
    return res.status(500).json({ success: false, message: "Something Went Wrong" });
  }
};

router.get("/get-all", getAllCategories);
router.post("/add-new", TokenVerify, AdminVerify, managersBlogOnly, addNewCategory);
router.patch(
  "/update/:categoryId",
  TokenVerify,
  AdminVerify,
  managersBlogOnly,
  adminUpdateSingleCategory
);
router.delete(
  "/delete/:categoryId",
  TokenVerify,
  AdminVerify,
  managersBlogOnly,
  adminDeleteCategory
);

export default router;
