import { Router } from "express";
import { getPublicAttributes, getPublicAttributeValue } from "../Controllers/AttributeController";

const router = Router();

router.get("/", getPublicAttributes);
router.get("/:attribute/:value", getPublicAttributeValue);

export default router;
