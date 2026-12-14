import { Router } from "express";
import { getAllOccasions } from "../AdminControllers/AdminOccasionControllers";
const router = Router();

router.get("/get-all", getAllOccasions);

export default router;
