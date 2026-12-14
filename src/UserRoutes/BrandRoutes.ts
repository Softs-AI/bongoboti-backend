import { Router } from "express";
import {
  getAllBrands,
  getSingleBrandDetailsByName,
} from "../Controllers/BrandsController";
import {
  getBrandLinks,
  getTaxonomyCounts,
} from "../Controllers/TaxonomyLinksController";
const router = Router();

router.get("/get-all", getAllBrands);
router.get("/single/:slug", getSingleBrandDetailsByName);
router.get("/links/:slug", getBrandLinks);
router.get("/product-counts", getTaxonomyCounts);

export default router;
