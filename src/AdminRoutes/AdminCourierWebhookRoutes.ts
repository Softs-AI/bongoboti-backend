import { Router } from "express";

import { receiveCarrybeeWebhook } from "../AdminControllers/AdminCarrybeeBookingApis";
import { receiveRedxWebhook } from "../AdminControllers/AdminRedxBookingApis";

const router = Router();

/**
 * Called by courier companies, not the admin panel, so there is no
 * `TokenVerify`: the handler checks the per-courier token in the URL instead.
 */
router.post("/redx/:courierId", receiveRedxWebhook);
// Carrybee proves itself with a shared secret in a header, not the URL.
router.post("/carrybee/:courierId", receiveCarrybeeWebhook);

export default router;
