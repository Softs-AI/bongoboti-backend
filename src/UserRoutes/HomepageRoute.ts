import { Router } from "express";
import {
  adminGetAllHomepage,
  adminGetSingleHomepage,
} from "../AdminControllers/AdminHomePageController";
import { getHomePageContent } from "../Controllers/HomePageController";
const router = Router();

router.get("/get-all-home", getHomePageContent);
router.get("/get-all", adminGetAllHomepage);
router.get("/single/:id", adminGetSingleHomepage);

export default router;
