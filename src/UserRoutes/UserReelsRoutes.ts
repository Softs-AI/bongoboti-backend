import { Router } from "express";
import { getAllReels } from "../AdminControllers/AdminReelsController";

const router = Router();

router.get("/get-all", getAllReels);

export default router;
