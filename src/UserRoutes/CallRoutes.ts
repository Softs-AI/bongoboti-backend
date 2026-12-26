import { Router } from "express";
import { receiveCallWebhook } from "../Controllers/CallWebhookController";

const router = Router();

/** Called by the call engine: its signature takes the place of a login. */
router.post("/webhook", receiveCallWebhook);

export default router;
