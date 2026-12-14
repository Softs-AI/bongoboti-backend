import { Router } from "express";

import {
  createMetaProductSets,
  exportMetaCatalogCsv,
  getMetaCatalog,
  getMetaCatalogBatchStatus,
  syncMetaCatalog,
  testMetaCatalog,
} from "../AdminControllers/AdminMetaCatalogController";
import AdminVerify from "../Middleware/adminVerify";
import TokenVerify from "../Middleware/TokenVerify";

const router = Router();

router.get("/", TokenVerify, AdminVerify, getMetaCatalog);
router.post("/test", TokenVerify, AdminVerify, testMetaCatalog);
router.post("/sync", TokenVerify, AdminVerify, syncMetaCatalog);
router.post("/product-sets", TokenVerify, AdminVerify, createMetaProductSets);
router.get("/status", TokenVerify, AdminVerify, getMetaCatalogBatchStatus);
router.get("/export", TokenVerify, AdminVerify, exportMetaCatalogCsv);

export default router;
