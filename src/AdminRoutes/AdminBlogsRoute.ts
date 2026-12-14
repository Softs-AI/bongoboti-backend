import { Router } from "express";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";
import {
  addNewBlog,
  adminCheckBlogSlug,
  adminDeleteBlog,
  adminGetAllBBlogs,
  adminGetBlogAuthors,
  adminUpdateBlogAuthor,
  adminUpdateSingleBlog,
  getAdminSingleBlogDetails,
} from "../AdminControllers/AdminBlogsController";
const router = Router();

router.get("/get-all", TokenVerify, AdminVerify, adminGetAllBBlogs);
router.get("/check-slug", TokenVerify, AdminVerify, adminCheckBlogSlug);
router.get("/authors", TokenVerify, AdminVerify, adminGetBlogAuthors);
router.patch("/authors/:userId", TokenVerify, AdminVerify, adminUpdateBlogAuthor);
router.get("/single/:blogId", TokenVerify, AdminVerify, getAdminSingleBlogDetails);
router.patch("/update/:blogId", TokenVerify, AdminVerify, adminUpdateSingleBlog);
router.delete("/delete/:blogId", TokenVerify, AdminVerify, adminDeleteBlog);
router.post("/add-new", TokenVerify, AdminVerify, addNewBlog);

export default router;
