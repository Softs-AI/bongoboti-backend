import { Router } from "express";
import { getAllFabrics } from "../AdminControllers/AdminFabricControllers";
const router = Router();

router.get("/get-all", getAllFabrics);

export default router;
