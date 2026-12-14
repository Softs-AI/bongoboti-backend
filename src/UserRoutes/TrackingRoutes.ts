import { Router } from "express";
import { trackVisitorEvent } from "../Controllers/TrackingController";

const router = Router();

// Public: called by the storefront on navigation and funnel actions.
router.post("/event", trackVisitorEvent);

export default router;
