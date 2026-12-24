import { Router } from "express";
import {
  addAttribute, addValue, deleteAttribute, deleteValue, getAttributesForAdmin,
  quickCreate, updateAttribute, updateValue,
} from "../AdminControllers/AdminAttributeController";
import TokenVerify from "../Middleware/TokenVerify";
import AdminVerify from "../Middleware/adminVerify";

const router = Router();
const admin = [TokenVerify, AdminVerify];

router.get("/", getAttributesForAdmin);
router.post("/", admin, addAttribute);
router.post("/quick", admin, quickCreate);
router.patch("/:id", admin, updateAttribute);
router.delete("/:id", admin, deleteAttribute);
router.post("/:id/values", admin, addValue);
router.patch("/:id/values/:valueId", admin, updateValue);
router.delete("/:id/values/:valueId", admin, deleteValue);

export default router;
