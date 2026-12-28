import { RequestHandler } from "express";
import { isSameSecret } from "../Utils/secrets";

/**
 * The POS calls the status webhook without a login, and it can mark an order
 * delivered or paid. Set POS_WEBHOOK_SECRET on the server and add it to the
 * address saved in the POS (`...sync-status-with-pos?token=<secret>`), or send
 * it as `x-webhook-token`.
 *
 * Until the secret is set the webhook stays open, so the sync does not stop.
 */
const PosWebhookVerify: RequestHandler = (req, res, next) => {
  const secret = (process.env.POS_WEBHOOK_SECRET ?? "").trim();
  if (!secret) {
    console.warn("POS webhook accepted without a check: POS_WEBHOOK_SECRET is not set");
    return next();
  }
  return isSameSecret(secret, req.get("x-webhook-token") ?? req.query.token)
    ? next()
    : res.status(401).json({ status: false, message: "Invalid webhook token" });
};

export default PosWebhookVerify;
