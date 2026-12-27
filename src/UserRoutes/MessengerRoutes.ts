import { Router } from "express";
import { receiveMessengerWebhook, verifyMessengerWebhook } from "../Controllers/MessengerWebhookController";
import { sendCardPicture } from "../messenger/cardPicture";

const router = Router();

/** Fetched by Meta for the product and order cards. */
router.get("/card/:file", sendCardPicture);

/** Called by Meta: the verify token and the signature take the place of a login. */
router.get("/webhook", verifyMessengerWebhook);
router.post("/webhook", receiveMessengerWebhook);

export default router;
