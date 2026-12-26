import { Router } from "express";
import { receiveMessengerWebhook, verifyMessengerWebhook } from "../Controllers/MessengerWebhookController";

const router = Router();

/** Called by Meta: the verify token and the signature take the place of a login. */
router.get("/webhook", verifyMessengerWebhook);
router.post("/webhook", receiveMessengerWebhook);

export default router;
