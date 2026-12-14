import { Router } from "express";
import { getSearchSuggestions } from "../Controllers/SearchSuggestionController";
import {
  getHomePageProductList,
  getOfferProductList,
  getProductList,
  getRelatedProducts,
  getSingleProductDetailsByName,
  searchProducts,
} from "../Controllers/ProductControllers";
const router = Router();

router.get("/get-all", getProductList);
router.get("/get-offers", getOfferProductList);
router.get("/get-related-products", getRelatedProducts);
router.get("/home/get-all", getHomePageProductList);
router.get("/search", searchProducts);
router.get("/suggestions", getSearchSuggestions);
router.get("/single/:productName", getSingleProductDetailsByName);
// router.get("/bulk-entry", productBulkEntryController);

export default router;
