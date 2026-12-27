import { RequestHandler } from "express";
import MessengerConversation from "../AdminModels/MessengerConversationModel";
import { readEvents, readReactions, readReads } from "../messenger/events";
import { fetchProfileName, isValidSignature } from "../messenger/metaApi";
import { pingInbox, queueReply } from "../messenger/queue";
import type { ReplyJob } from "../messenger/replyJob";
import { loadConnection, loadVerifyToken } from "../messenger/settings";
import { storeEvent, storeReaction, storeRead } from "../messenger/store";

/** Meta calls this once, when the webhook address is entered in the Meta app. */
export const verifyMessengerWebhook: RequestHandler = async (req, res) => {
  try {
    const { "hub.mode": mode, "hub.verify_token": token, "hub.challenge": challenge } = req.query;
    if (mode !== "subscribe" || typeof token !== "string" || token !== (await loadVerifyToken())) {
      return res.sendStatus(403);
    }
    return res.status(200).type("text/plain").send(String(challenge ?? ""));
  } catch (error: any) {
    console.error(`messenger: webhook check failed (${error?.name ?? "Error"})`);
    return res.sendStatus(500);
  }
};

/** `req.body` is the raw body here (see index.ts): the signature covers the exact bytes. */
export const receiveMessengerWebhook: RequestHandler = async (req, res) => {
  try {
    const connection = await loadConnection();
    if (!connection) return res.sendStatus(503);
    if (!isValidSignature(req.body, req.headers["x-hub-signature-256"], connection.appSecret)) return res.sendStatus(403);

    let body: unknown;
    try {
      body = JSON.parse(req.body.toString("utf8"));
    } catch {
      return res.sendStatus(400);
    }
    const events = readEvents(body).filter((event) => event.pageId === connection.pageId);
    const toAnswer: { job: ReplyJob; pausedUntil?: Date }[] = [];
    for (const event of events) {
      const stored = await storeEvent(event);
      if (event.kind === "customer" && connection.aiEnabled && stored.messageId) {
        toAnswer.push({
          job: { conversationId: stored.conversationId, messageId: stored.messageId },
          pausedUntil: stored.pausedUntil,
        });
      }
      if (event.kind === "customer" && stored.isNew && !stored.hasName) {
        // Not awaited: Meta wants its answer within 5 seconds.
        void fetchProfileName(connection, event.psid)
          .then(async (name) => {
            if (name) await MessengerConversation.updateOne({ _id: stored.conversationId }, { $set: { name } });
          })
          .catch(() => undefined);
      }
    }
    const reactions = readReactions(body).filter((reaction) => reaction.pageId === connection.pageId);
    for (const reaction of reactions) {
      const stored = await storeReaction(reaction);
      if (stored?.isNew && stored.messageId && connection.aiEnabled) {
        toAnswer.push({ job: { conversationId: stored.conversationId, messageId: stored.messageId }, pausedUntil: stored.pausedUntil });
      }
    }
    const reads = readReads(body).filter((read) => read.pageId === connection.pageId);
    for (const read of reads) await storeRead(read);
    if (events.length || reactions.length || reads.length) pingInbox();
    // Last: when Redis is down everything is saved already, and Meta's next try queues it.
    await Promise.all(toAnswer.map(({ job, pausedUntil }) => queueReply(job, pausedUntil)));
    return res.sendStatus(200);
  } catch (error: any) {
    // Not a 200, so Meta delivers it again.
    console.error(`messenger: webhook failed (${error?.name ?? "Error"})`);
    return res.sendStatus(500);
  }
};
