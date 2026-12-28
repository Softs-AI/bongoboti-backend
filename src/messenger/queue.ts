import { Queue, Worker } from "bullmq";
import { customSocketIo } from "..";
import MessengerConversation from "../AdminModels/MessengerConversationModel";
import { getGeminiClient } from "../assistant/geminiClient";
import { createAdminNotification } from "../Utils/AdminNotifications";
import { Card, pickShown, searchOrBrowse, similarProducts } from "../Utils/catalogueTools";
import { getAttributes } from "../Utils/attributeStore";
import { callSettings } from "../calls/settings";
import { withTimeout } from "../Utils/withTimeout";
import { bullRedisConnection } from "../workers/redisConnection";
import { lettersOf, runAgent } from "./agent";
import { emailStaff } from "./alerts";
import { canReply } from "./events";
import { openCase } from "./cases";
import { noteDecision } from "./decisions";
import { readAttachments } from "./files";
import { memoryForAi, memoryForStaff } from "./memory";
import { detailsWithKnowledge, loadPhoto, Photo, pickPhotos } from "./knowledge";
import { MetaApiError, sendCards, sendFile, sendOrderCard, sendTemplate, sendText, sendTyping, splitText } from "./metaApi";
import { FAST_MODELS, REPLY_GIVE_UP_MS } from "./models";
import { planCall, planCallback } from "../calls/plan";
import { confirmInChat } from "../calls/queue";
import { draftSessionId, orderStateFor, quoteOrder, saveDraft } from "./orderDraft";
import { answerConversation, ReplyDeps, ReplyJob } from "./replyJob";
import { claimTry, endRestriction, isRestriction, loadRestriction, noteRestriction } from "./restriction";
import { alertEmailsOr, loadConnection } from "./settings";
import { aiMessagesLastHour, aiRepliesLastHour, claimSending, forgottenConversations, historyFor, markAnswered, shownBefore, storeOutgoing, unansweredMessages, waitingConversations } from "./store";

const QUEUE = "messenger-replies";
/** Customers often send one thought as several messages. */
const WAIT_MS = 2500;
/** Staff are not emailed about the same customer more often than this. */
const ALERT_AGAIN_MS = 60 * 60 * 1000;
/** From this many AI messages to a customer in an hour, several cards go out as one message. */
const BUSY_CHAT = 12;
/** Between customers after a restriction, so the first answers do not bring the next one. */
const RELEASE_GAP_MS = 20 * 1000;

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
export const answerWaiting = async (conversationId: string, attempt = String(Date.now()), delay = 0): Promise<void> => {
  const waiting = await unansweredMessages(conversationId);
  const last = waiting[waiting.length - 1];
  if (!last) return;
  const job: ReplyJob = { conversationId, messageId: last.id };
  // An id of its own: the message's first job may still be on record.
  await withTimeout(queue.add("reply", job, { jobId: `${last.id}-${attempt}`, delay }), "Redis is not reachable");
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

/** Every message to a customer goes through here, so a restriction is noticed, and its end too. */
const watched = async (conversationId: string, send: () => Promise<string>): Promise<string> => {
  let mid: string;
  try {
    mid = await send();
  } catch (error) {
    if (isRestriction(error) && (await noteRestriction((error as MetaApiError).retryInMs))) {
      await notify(conversationId, "messenger_needs_human", "Meta has paused messages from your Page", "Customers get no replies for now. If it lasts, see Page Status on Facebook. The AI answers the waiting customers once Meta allows it.").catch(() => undefined);
      pingInbox();
    }
    throw error;
  }
  // The message is out: nothing here may make it look failed.
  if (await endRestriction().catch(() => false)) void releaseWaiting().catch(() => console.error("messenger: could not queue the waiting customers"));
  return mid;
};

const releaseWaiting = async () => {
  const attempt = `free-${Date.now()}`;
  // Whoever has waited longest first: their 24 hours run out soonest.
  for (const [i, id] of (await waitingConversations()).reverse().entries()) {
    await answerWaiting(id, attempt, (i + 1) * RELEASE_GAP_MS).catch(() => console.error("messenger: a waiting customer could not be queued"));
  }
  pingInbox();
};

/** Sends text in pieces Meta accepts and saves each. Throws a MetaApiError. */
export const sendAndStoreText = async (
  conversationId: string,
  text: string,
  by: { from: "ai" } | { from: "admin"; adminName: string },
) => {
  const { connection, conversation } = await target(conversationId);
  const byPerson = by.from === "admin" && !canReply(conversation.lastCustomerMessageAt, new Date());
  for (const part of splitText(text)) {
    const mid = await watched(conversationId, () => sendText(connection, conversation.psid, part, byPerson));
    await storeOutgoing({ conversationId, mid, text: part, ...by });
  }
  pingInbox();
};

/** In the letters the customer writes in. */
export const inTheirLetters = async (conversationId: string, words: { text: string; latin: string }): Promise<string> => {
  return lettersOf(await historyFor(conversationId)).includes("Latin letters only") ? words.latin : words.text;
};

export const sendAndStoreTemplate = async (conversationId: string, template: { name: string; language: string; text: string }, value: string) => {
  const { connection, conversation } = await target(conversationId);
  const mid = await watched(conversationId, () => sendTemplate(connection, conversation.psid, template, value));
  await storeOutgoing({ conversationId, mid, from: "ai", text: template.text.replace("{{1}}", value) });
  pingInbox();
};

export const sendAndStoreFile = async (
  conversationId: string,
  file: Parameters<typeof sendFile>[2],
  storageKey: string,
  adminName: string,
) => {
  const { connection, conversation } = await target(conversationId);
  const mid = await watched(conversationId, () => sendFile(connection, conversation.psid, file, !canReply(conversation.lastCustomerMessageAt, new Date())));
  await storeOutgoing({ conversationId, mid, from: "admin", adminName, attachments: [{ type: file.type, url: storageKey }] });
  pingInbox();
};

export const alertEmails = async () => alertEmailsOr((await loadConnection())?.alertEmails);

/** In the admin panel, and by email. */
export const notify = async (
  conversationId: string,
  type: "messenger_needs_human" | "messenger_order_draft" | "messenger_order_update" | "messenger_assigned" | "automation",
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
  await openCase(conversationId, reason);
  if (flagged) {
    const sofar = memoryForStaff(flagged.memory);
    await notify(conversationId, "messenger_needs_human", title, `${flagged.name || "Messenger customer"}: ${reason}${sofar ? `\n${sofar}` : ""}`);
  }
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
  claim: claimSending,
  note: noteDecision,
  isAiOn,
  async isHeld() {
    const restriction = await loadRestriction();
    return Boolean(restriction && Number(restriction.nextTryAt) > Date.now());
  },
  mayTry: () => claimTry(),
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
    // In a long chat that would be too many messages for Meta.
    const busy = (await aiMessagesLastHour(conversationId)) >= BUSY_CHAT;
    const messages = busy ? [products] : products.map((product) => [product]);
    for (const [i, cards] of messages.entries()) {
      try {
        const mid = await watched(conversationId, () => sendCards(connection, conversation.psid, cards));
        await storeOutgoing({ conversationId, mid, from: "ai", products: cards });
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
      const mid = await watched(conversationId, () => sendFile(connection, conversation.psid, { type: "image", mimeType, name: key.split("/").pop() ?? "photo", data }));
      await storeOutgoing({ conversationId, mid, from: "ai", attachments: [{ type: "image", url: key }], heard: `[photo sent${product ? ` of ${product}` : ""}: ${note || "the product"}]` });
    }
    pingInbox();
  },
  async sendOrder(conversationId, order, bangla) {
    const { connection, conversation } = await target(conversationId);
    const mid = await watched(conversationId, () => sendOrderCard(connection, conversation.psid, order, bangla));
    const items = order.lines.map((l) => `${l.quantity} x ${l.name}`).join(", ");
    await storeOutgoing({ conversationId, mid, from: "ai", products: order.products, heard: `[order card sent: ${items}, delivery ${order.delivery} BDT, total ${order.total} BDT]` });
    pingInbox();
  },
  async think(conversationId) {
    const [{ connection, conversation }, client, history, orderState, catalogue, shown] = await Promise.all([
      target(conversationId),
      getGeminiClient(undefined, { backups: FAST_MODELS, giveUpMs: REPLY_GIVE_UP_MS }),
      historyFor(conversationId),
      orderStateFor(conversationId),
      catalogueOverview(),
      shownBefore(conversationId),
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
      memory: memoryForAi(conversation.memory, shown),
      askedTeam: conversation.needsHuman ? conversation.humanReason : "",
      tools: {
        search: (query, maxPrice) => searchOrBrowse(query, known, maxPrice),
        details: (slug) => detailsWithKnowledge(slug, known, photos),
        similar: (slug, maxPrice) => similarProducts(slug, known, maxPrice),
        photos: (productId, numbers) => pickPhotos(productId, numbers, photos),
        show: (ids) => pickShown(ids, known),
        quote: (items, insideDhaka) => quoteOrder(conversationId, items, insideDhaka),
        confirm: () => confirmInChat(draftSessionId(conversationId)),
        async callLater(time, until) {
          const planned = await planCallback(draftSessionId(conversationId), time, until);
          pingInbox();
          if (!("forTeam" in planned)) return planned;
          await callTeam(conversationId, "A customer asked for a call", planned.forTeam);
          return { content: `Passed on: a person calls them at ${planned.when}. Tell the customer, without the word team. If no mobile number of theirs is known, ask for it.` };
        },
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
    const restriction = await loadRestriction();
    if (restriction) {
      if (Number(restriction.nextTryAt) > Date.now()) return;
      // One customer's reply is the try. When it goes out, the others follow.
      const [first] = await waitingConversations();
      if (first) await answerWaiting(first, `try-${Number(restriction.nextTryAt)}`);
      return;
    }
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
