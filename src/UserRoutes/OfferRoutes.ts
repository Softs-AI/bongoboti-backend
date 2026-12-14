import { Router } from "express";
import {
  getAllSpecialOffers,
  getNavbarSpecialOffers,
  getSingleSpecialOfferBySlug
} from "../AdminControllers/AdminHomepageOfferControllers";
const router = Router();

router.get("/get-all", getAllSpecialOffers);
// Offers pinned to the storefront navbar, without their products.
router.get("/navbar", getNavbarSpecialOffers);
router.get("/single/:slug", getSingleSpecialOfferBySlug);

export default router;
