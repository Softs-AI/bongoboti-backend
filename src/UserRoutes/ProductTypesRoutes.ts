import { Router } from "express";
import {
  getAllProductTypes,
  getAllProductTypesWithCategories,
  getSingleProductTypesDetailsByName,
} from "../AdminControllers/AdminProductTypesController";
import { getProductTypeLinks } from "../Controllers/TaxonomyLinksController";
const router = Router();

router.get("/get-all", getAllProductTypes);
router.get("/get-all-with-sub", getAllProductTypesWithCategories);
router.get("/single/:slug", getSingleProductTypesDetailsByName);
router.get("/links/:slug", getProductTypeLinks);

export default router;
