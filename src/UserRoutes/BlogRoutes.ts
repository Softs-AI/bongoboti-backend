import { Router } from "express";
import {
  countBlogView,
  getAllBlogs,
  getBlogAuthors,
  getBlogCategories,
  getBlogDetails,
  getBlogsByAuthor,
  getBlogTags,
} from "../Controllers/BlogControllers";
const router = Router();

router.get("/get-all", getAllBlogs);
router.get("/get-blogs-by-author/:authorId", getBlogsByAuthor);
router.get("/get-blog-categories", getBlogCategories);
router.get("/tags", getBlogTags);
router.get("/authors", getBlogAuthors);
router.get("/single/:id", getBlogDetails);
router.post("/view/:slug", countBlogView);

export default router;
