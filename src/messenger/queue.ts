import { Queue, Worker } from "bullmq";
import { customSocketIo } from "..";
import MessengerConversation from "../AdminModels/MessengerConversationModel";
import { getGeminiClient } from "../assistant/geminiClient";
import { createAdminNotification } from "../Utils/AdminNotifications";
import { Card, pickShown, searchOrBrowse } from "../Utils/catalogueTools";
import { getAttributes } from "../Utils/attributeStore";
import { callSettings } from "../calls/settings";
import { withTimeout } from "../Utils/withTimeout";
import { bullRedisConnection } from "../workers/redisConnection";
import { runAgent } from "./agent";
import { emailStaff } from "./alerts";
import { readAttachments } from "./files";
import { detailsWithKnowledge, loadPhoto, Photo, pickPhotos } from "./knowledge";
import { sendCards, sendFile, sendOrderCard, sendText, sendTyping, splitText } from "./metaApi";
import { FAST_MODELS, REPLY_TIMEOUT_MS } from "./models";
import { planCall } from "../calls/plan";
import { confirmInChat } from "../calls/queue";
import { draftSessionId, orderStateFor, quoteOrder, saveDraft } from "./orderDraft";
import { answerConversation, ReplyDeps, ReplyJob } from "./replyJob";
import { alertEmailsOr, loadConnection } from "./settings";
import { aiRepliesLastHour, forgottenConversations, historyFor, markAnswered, storeOutgoing, unansweredMessages } from "./store";

const QUEUE = "messenger-replies";
/** Customers often send one thought as several messages. */
const WAIT_MS = 2500;
/** Staff are not emailed about the same customer more often than this. */
const ALERT_AGAIN_MS = 60 * 60 * 1000;

const queue = new Queue(QUEUE, {
  connection: bullRedisConnection,
  defaultJobOptions: { attempts: 1, removeOnComplete: 100, removeOnFail: 100 },
});

/** While staff are writing themselves, the job waits: they may have answered by then. */
export const queueReply = async (job: ReplyJob, pausedUntil?: Date): Promise<void> => {
  const delay = Math.max(WAIT_MS, Number(pausedUntil ?? 0) - Date.now() + 1000);
  await withTimeout(queue.add("reply", job, { jobId: job.messageId, delay }), "Redis is not reachable");
};

/** For when AI is turned on again: the customer may be waiting already. The same `attempt` is queued only once. */
export const answerWaiting = async (conversationId: string, attempt = String(Date.now())): Promise<void> => {
  const waiting = await unansweredMessages(conversationId);
  const last = waiting[waiting.length - 1];
  if (!last) return;
  const job: ReplyJob = { conversationId, messageId: last.id };
  // An id of its own: the message's first job may still be on record.
  await withTimeout(queue.add("reply", job, { jobId: `${last.id}-${attempt}` }), "Redis is not reachable");
};

/** The socket has no login, so it says only that something changed. */
export const pingInbox = () => {
  try {
    customSocketIo?.emit("messenger:changed", { at: Date.now() });
  } catch {
    /* socket not ready: the inbox also polls */
  }
};

export const conversationLink = (id: string) => `/messenger?conversation=${id}`;

const target = async (conversationId: string) => {
  const [connection, conversation] = await Promise.all([
    loadConnection(),
    MessengerConversation.findById(conversationId).lean(),
  ]);
  if (!connection || !conversation) throw new Error("The Page is not connected");
  return { connection, conversation };
};

/** Sends text in pieces Meta accepts and saves each. Throws a MetaApiError. */
export const sendAndStoreText = async (
  conversationId: string,
  text: string,
  by: { from: "ai" } | { from: "admin"; adminName: string },
) => {
  const { connection, conversation } = await target(conversationId);
  for (const part of splitText(text)) {
    const mid = await sendText(connection, conversation.psid, part);
    await storeOutgoing({ conversationId, mid, text: part, ...by });
  }
  pingInbox();
};

export const sendAndStoreFile = async (
  conversationId: string,
  file: Parameters<typeof sendFile>[2],
  storageKey: string,
  adminName: string,
) => {
  const { connection, conversation } = await target(conversationId);
  const mid = await sendFile(connection, conversation.psid, file);
  await storeOutgoing({ conversationId, mid, from: "admin", adminName, attachments: [{ type: file.type, url: storageKey }] });
  pingInbox();
};

export const alertEmails = async () => alertEmailsOr((await loadConnection())?.alertEmails);

/** In the admin panel, and by email. */
const notify = async (
  conversationId: string,
  type: "messenger_needs_human" | "messenger_order_draft",
  title: string,
  message: string,
  byEmail = true,
) => {
  const to = byEmail ? await alertEmails() : [];
  // Not awaited: the customer's answer must not wait for a mail server.
  if (to.length) void emailStaff(to, title, message, conversationLink(conversationId)).catch(() => undefined);
  await createAdminNotification({
    type,
    severity: type === "messenger_needs_human" ? "warning" : "info",
    title,
    message,
    entityType: "conversation",
    entityId: conversationId,
    link: conversationLink(conversationId),
  });
};

/**
 * Marks the customer as needing a person. The AI goes on answering: often
 * nobody is there to take over. Returns false when staff knew already.
 */
export const callTeam = async (conversationId: string, title: string, reason: string): Promise<boolean> => {
  const now = new Date();
  const flagged = await MessengerConversation.findOneAndUpdate(
    {
      _id: conversationId,
      $or: [{ needsHuman: false }, { alertedAt: null }, { alertedAt: { $lt: new Date(now.getTime() - ALERT_AGAIN_MS) } }],
    },
    { $set: { needsHuman: true, humanReason: reason, alertedAt: now } },
  ).lean();
  if (flagged) await notify(conversationId, "messenger_needs_human", title, `${flagged.name || "Messenger customer"}: ${reason}`);
  else await MessengerConversation.updateOne({ _id: conversationId }, { $set: { humanReason: reason } });
  pingInbox();
  return Boolean(flagged);
};

const MAX_VALUES = 25;

/** What the shop sells, in the admin's own attribute names. */
const catalogueOverview = async () =>
  (await getAttributes())
    .filter((a) => a.values.length)
    .map((a) => `- ${a.name}: ${a.values.slice(0, MAX_VALUES).map((v) => v.name).join(", ")}`)
    .join("\n")
    .slice(0, 2500);

export const isAiOn = async (conversationId: string): Promise<boolean> => {
  const [connection, conversation] = await Promise.all([
    loadConnection(),
    MessengerConversation.findById(conversationId).select("aiOn aiPausedUntil").lean(),
  ]);
  return Boolean(connection?.aiEnabled && conversation?.aiOn && Number(conversation.aiPausedUntil ?? 0) <= Date.now());
};

const deps: ReplyDeps = {
  isAiOn,
  unanswered: unansweredMessages,
  readFiles: readAttachments,
  aiRepliesLastHour: async (id) => aiRepliesLastHour(id),
  markAnswered,
  async typing(id) {
    const { connection, conversation } = await target(id);
    await sendTyping(connection, conversation.psid);
  },
  sendText: (id, text) => sendAndStoreText(id, text, { from: "ai" }),
  async sendCards(conversationId, products) {
    const { connection, conversation } = await target(conversationId);
    // One message each: phones show only the first card of a carousel, and many customers never swipe.
    for (const [i, product] of products.entries()) {
      try {
        const mid = await sendCards(connection, conversation.psid, [product]);
        await storeOutgoing({ conversationId, mid, from: "ai", products: [product] });
      } catch (error: any) {
        if (!i) throw error;
        // The customer has some to choose from, so the reply goes on.
        console.error(`messenger: ${products.length - i} of ${products.length} cards not sent (${error?.name ?? "Error"})`);
        break;
      }
    }
    pingInbox();
  },
  async sendPhotos(conversationId, photos) {
    const { connection, conversation } = await target(conversationId);
    for (const { key, note, product } of photos) {
      const { data, mimeType } = await loadPhoto(key);
      const mid = await sendFile(connection, conversation.psid, { type: "image", mimeType, name: key.split("/").pop() ?? "photo", data });
      await storeOutgoing({ conversationId, mid, from: "ai", attachments: [{ type: "image", url: key }], heard: `[photo sent${product ? ` of ${product}` : ""}: ${note || "the product"}]` });
    }
    pingInbox();
  },
  async sendOrder(conversationId, order, bangla) {
    const { connection, conversation } = await target(conversationId);
    const mid = await sendOrderCard(connection, conversation.psid, order, bangla);
    const items = order.lines.map((l) => `${l.quantity} x ${l.name}`).join(", ");
    await storeOutgoing({ conversationId, mid, from: "ai", products: order.products, heard: `[order card sent: ${items}, delivery ${order.delivery} BDT, total ${order.total} BDT]` });
    pingInbox();
  },
  async think(conversationId) {
    const [{ connection, conversation }, client, history, orderState, catalogue] = await Promise.all([
      target(conversationId),
      getGeminiClient(undefined, { backups: FAST_MODELS, timeoutMs: REPLY_TIMEOUT_MS }),
      historyFor(conversationId),
      orderStateFor(conversationId),
      catalogueOverview(),
    ]);
    if (!client) throw new Error("No Gemini key is saved");
    const known = new Map<string, Card>();
    const photos = new Map<string, Photo[]>();
    return runAgent({
      client,
      model: FAST_MODELS[0],
      history,
      shopFacts: connection.shopFacts,
      orderState: orderState.text,
      orderNumbers: orderState.orderNumbers,
      catalogue,
      askedTeam: conversation.needsHuman ? conversation.humanReason : "",
      tools: {
        search: (query, maxPrice) => searchOrBrowse(query, known, maxPrice),
        details: (slug) => detailsWithKnowledge(slug, known, photos),
        photos: (productId, numbers) => pickPhotos(productId, numbers, photos),
        show: (ids) => pickShown(ids, known),
        quote: quoteOrder,
        confirm: () => confirmInChat(draftSessionId(conversationId)),
        async tellTeam(question) {
          await callTeam(conversationId, "A Messenger customer has a question", question);
        },
        async saveDraft(input) {
          const { created, draft, ...outcome } = await saveDraft(conversationId, input);
          // The order is saved either way: staff can call from the panel.
          if (draft) await planCall(draftSessionId(conversationId)).catch(() => console.error("calls: could not plan a call"));
          if (created && draft) {
            const { enabled } = await callSettings();
            const next = enabled ? "They are called to confirm it." : "Check the draft and confirm it.";
            // With calls on, the email comes once the customer has confirmed.
            await notify(conversationId, "messenger_order_draft", "New Messenger order draft", `${draft.name} (${draft.phoneNumber}) wants to order. ${next}`, !enabled);
          }
          pingInbox();
          return outcome;
        },
      },
    });
  },
  async handover(conversationId, reason) {
    return callTeam(conversationId, "A Messenger customer needs a person", reason);
  },
};

const RESCUE_EVERY_MS = 60 * 1000;

/** Nobody may be left without an answer, whatever happened to their job. */
const rescueForgotten = async () => {
  try {
    if (!(await loadConnection())?.aiEnabled) return;
    for (const { conversationId, attempt } of await forgottenConversations()) await answerWaiting(conversationId, `again-${attempt}`);
  } catch (error: any) {
    console.error(`messenger: could not look for waiting customers (${error?.name ?? "Error"})`);
  }
};

export const startMessengerWorker = () => {
  setInterval(() => void rescueForgotten(), RESCUE_EVERY_MS).unref();
  const worker = new Worker(QUEUE, (job) => answerConversation(job.data as ReplyJob, deps), {
    connection: bullRedisConnection,
    concurrency: 5,
    // A job cut off by a restart may have sent its reply already.
    maxStalledCount: 0,
  });
  worker.on("failed", (job, error) => {
    console.error(`messenger: reply job failed (${error?.name ?? "Error"})`);
    const id = (job?.data as ReplyJob | undefined)?.conversationId;
    if (id) void deps.handover(id, "The AI reply stopped unexpectedly").catch(() => undefined);
  });
  worker.on("error", (error) => console.error(`messenger: worker error (${error?.name ?? "Error"})`));
};
