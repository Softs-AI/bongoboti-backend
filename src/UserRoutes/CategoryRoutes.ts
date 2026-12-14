import { Router } from "express";
import {
  getAllCategories,
  getSingleCategoryDetailsByName,
} from "../AdminRoutes/CategoryControllers";
import { getCategoryLinks } from "../Controllers/TaxonomyLinksController";
const router = Router();

router.get("/get-all", getAllCategories);
router.get("/single/:slug", getSingleCategoryDetailsByName);
router.get("/links/:slug", getCategoryLinks);

export default router;
