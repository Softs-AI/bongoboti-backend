import { Router } from "express";
import {
  createSpecialOffer,
  deleteSpecialOffer,
  getAllSpecialOffers,
  getSingleSpecialOffer,
  reorderSpecialOffers,
  updateSpecialOffer,
} from "../AdminControllers/AdminHomepageOfferControllers";

import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";

const router = Router();

/*
|--------------------------------------------------------------------------
| Special Offer Routes (Admin)
|--------------------------------------------------------------------------
*/

// ✅ Create new special offer
router.post(
  "/add-new",
  TokenVerify,
  AdminVerify,
  createSpecialOffer
);

// ✅ Get all special offers
router.get(
  "/get-all",
  TokenVerify,
  AdminVerify,
  getAllSpecialOffers
);

// ✅ Get single special offer
router.get(
  "/single/:id",
  TokenVerify,
  AdminVerify,
  getSingleSpecialOffer
);

router.put("/reorder", TokenVerify, AdminVerify, reorderSpecialOffers);

// ✅ Update special offer
router.put(
  "/update/:id",
  TokenVerify,
  AdminVerify,
  updateSpecialOffer
);

// ✅ Delete special offer
router.delete(
  "/delete/:id",
  TokenVerify,
  AdminVerify,
  deleteSpecialOffer
);


export default router;