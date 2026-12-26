import { Queue, Worker } from "bullmq";
import { customSocketIo } from "..";
import MessengerConversation from "../AdminModels/MessengerConversationModel";
import { getGeminiClient } from "../assistant/geminiClient";
import { loadGeminiModel } from "../assistant/geminiKey";
import { createAdminNotification } from "../Utils/AdminNotifications";
import { Card, getProductDetails, pickShown, searchOrBrowse } from "../Utils/catalogueTools";
import { getAttributes } from "../Utils/attributeStore";
import { withTimeout } from "../Utils/withTimeout";
import { bullRedisConnection } from "../workers/redisConnection";
import { runAgent } from "./agent";
import { sendCards, sendText, sendTyping, splitText } from "./metaApi";
import { orderStateFor, quoteOrder, saveDraft } from "./orderDraft";
import { answerConversation, ReplyDeps, ReplyJob } from "./replyJob";
import { loadConnection } from "./settings";
import { aiRepliesLastHour, historyFor, markAnswered, storeOutgoing, unansweredMessages } from "./store";

const QUEUE = "messenger-replies";
/** Customers often send one thought as several messages. */
const WAIT_MS = 4000;

const queue = new Queue(QUEUE, {
  connection: bullRedisConnection,
  defaultJobOptions: { attempts: 1, removeOnComplete: 100, removeOnFail: 100 },
});

export const queueReply = async (job: ReplyJob): Promise<void> => {
  await withTimeout(queue.add("reply", job, { jobId: job.messageId, delay: WAIT_MS }), "Redis is not reachable");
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

const notify = (conversationId: string, type: "messenger_needs_human" | "messenger_order_draft", title: string, message: string) =>
  createAdminNotification({
    type,
    severity: type === "messenger_needs_human" ? "warning" : "info",
    title,
    message,
    entityType: "conversation",
    entityId: conversationId,
    link: conversationLink(conversationId),
  });

const MAX_VALUES = 25;

/** What the shop sells, in the admin's own attribute names. */
const catalogueOverview = async () =>
  (await getAttributes())
    .filter((a) => a.values.length)
    .map((a) => `- ${a.name}: ${a.values.slice(0, MAX_VALUES).map((v) => v.name).join(", ")}`)
    .join("\n")
    .slice(0, 2500);

const deps: ReplyDeps = {
  async isAiOn(conversationId) {
    const [connection, conversation] = await Promise.all([
      loadConnection(),
      MessengerConversation.findById(conversationId).select("aiOn").lean(),
    ]);
    return Boolean(connection?.aiEnabled && conversation?.aiOn);
  },
  unanswered: unansweredMessages,
  aiRepliesLastHour: async (id) => aiRepliesLastHour(id),
  markAnswered,
  async typing(id) {
    const { connection, conversation } = await target(id);
    await sendTyping(connection, conversation.psid);
  },
  sendText: (id, text) => sendAndStoreText(id, text, { from: "ai" }),
  async sendCards(conversationId, products) {
    const { connection, conversation } = await target(conversationId);
    const mid = await sendCards(connection, conversation.psid, products);
    await storeOutgoing({ conversationId, mid, from: "ai", products });
    pingInbox();
  },
  async think(conversationId) {
    const [{ connection }, client, model, history, orderState, catalogue] = await Promise.all([
      target(conversationId),
      getGeminiClient(),
      loadGeminiModel(),
      historyFor(conversationId),
      orderStateFor(conversationId),
      catalogueOverview(),
    ]);
    if (!client) throw new Error("No Gemini key is saved");
    const known = new Map<string, Card>();
    return runAgent({
      client,
      model,
      history,
      shopFacts: connection.shopFacts,
      orderState,
      catalogue,
      tools: {
        search: (query) => searchOrBrowse(query, known),
        details: (slug) => getProductDetails(slug, known),
        show: (ids) => pickShown(ids, known),
        quote: quoteOrder,
        async tellTeam(question) {
          await MessengerConversation.updateOne({ _id: conversationId }, { $set: { needsHuman: true, humanReason: question } });
          await notify(conversationId, "messenger_needs_human", "A Messenger customer has a question", question);
          pingInbox();
        },
        async saveDraft(input) {
          const { created, draft, ...outcome } = await saveDraft(conversationId, input);
          if (created && draft) {
            await notify(conversationId, "messenger_order_draft", "New Messenger order draft", `${draft.name} wants to order. Check the draft and confirm it.`);
          }
          pingInbox();
          return outcome;
        },
      },
    });
  },
  async handover(conversationId, reason) {
    const conversation = await MessengerConversation.findByIdAndUpdate(conversationId, {
      $set: { aiOn: false, needsHuman: true, humanReason: reason },
    }).lean();
    await notify(conversationId, "messenger_needs_human", "A Messenger customer needs a person", `${conversation?.name || "Messenger customer"}: ${reason}`);
    pingInbox();
  },
};

export const startMessengerWorker = () => {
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
