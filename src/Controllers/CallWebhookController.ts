import { RequestHandler } from "express";
import { isFromEngine } from "../calls/engine";
import { recordCall } from "../calls/queue";
import { loadWebhookSecret } from "../calls/settings";

/** The call engine reports each step of a call. `req.body` is raw, see index.ts. */
export const receiveCallWebhook: RequestHandler = async (req, res) => {
  try {
    if (!isFromEngine(req.body, req.headers["x-webhook-signature"], await loadWebhookSecret())) return res.sendStatus(403);
    let event: any;
    try {
      event = JSON.parse(req.body.toString("utf8"));
    } catch {
      return res.sendStatus(400);
    }
    if (event?.type === "call.updated") await recordCall(event.data);
    return res.sendStatus(200);
  } catch (error: any) {
    // Not a 200, so it is sent again.
    console.error(`calls: webhook failed (${error?.name ?? "Error"})`);
    return res.sendStatus(500);
  }
};
