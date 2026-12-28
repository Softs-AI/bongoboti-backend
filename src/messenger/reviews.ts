import MessengerConversation from "../AdminModels/MessengerConversationModel";
import MessengerMessage from "../AdminModels/MessengerMessageModel";
import MessengerReview from "../AdminModels/MessengerReviewModel";
import { getGeminiClient } from "../assistant/geminiClient";
import { agentConduct, ChatLine, conductOf, readReview, reviewRequest } from "./conduct";
import { Memory, readMemory } from "./memory";
import { FAST_MODELS } from "./models";
import { pingInbox } from "./queue";
import { readJson } from "./readJson";

const EVERY_MS = 15 * 1000;
/** A chat is read once it has been quiet this long: people send one thought as several messages. */
const QUIET_MS = 30 * 1000;
/** Older chats are not worth the cost. */
const OLDEST_MS = 30 * 24 * 60 * 60 * 1000;
const PER_ROUND = 5;
const LINES = 60;
/** Enough to judge how the whole chat was handled, not only its newest lines. */
const EARLIER = 30;
const GIVE_UP_MS = 45_000;
/** After a failure, such as a used-up limit: customers' replies need the same key. */
const REST_MS = 3 * 60 * 1000;

const FIELDS = "from adminName text heard sentAt";
const toLine = (m: any): ChatLine => ({
  id: String(m._id),
  from: m.from,
  adminName: m.adminName,
  // What the AI heard belongs to a customer's voice message; on the shop's side it is a note of ours.
  text: [m.text, m.from === "customer" ? m.heard : ""].filter(Boolean).join("\n").trim(),
  at: m.sentAt,
});

const due = () => {
  const now = Date.now();
  return MessengerConversation.find({
    lastMessageAt: { $gte: new Date(now - OLDEST_MS), $lt: new Date(now - QUIET_MS) },
    $or: [{ reviewedUpTo: null }, { $expr: { $lt: ["$reviewedUpTo", "$lastMessageAt"] } }],
  })
    .sort({ lastMessageAt: -1 })
    .limit(PER_ROUND)
    .select("reviewedUpTo lastMessageAt memory")
    .lean();
};

const reviewNext = async (conversation: { _id: unknown; reviewedUpTo?: Date; lastMessageAt: Date; memory?: Memory }) => {
  const conversationId = conversation._id as string;
  const after = conversation.reviewedUpTo ?? new Date(Date.now() - OLDEST_MS);
  // Not part of the chat's own changes, so `updatedAt` stays.
  const done = (upTo: Date, more: object = {}) =>
    MessengerConversation.updateOne({ _id: conversationId }, { $max: { reviewedUpTo: upTo }, ...more }, { timestamps: false });

  const found = await MessengerMessage.find({ conversationId, sentAt: { $gt: after } }).sort({ sentAt: 1, _id: 1 }).limit(LINES).select(FIELDS).lean();
  const upTo = found.length === LINES ? found[found.length - 1].sentAt : conversation.lastMessageAt;
  const lines = found.map(toLine).filter((line) => line.text);
  if (!lines.length) return void (await done(upTo));

  const [client, earlier] = await Promise.all([
    getGeminiClient(undefined, { backups: FAST_MODELS, giveUpMs: GIVE_UP_MS }),
    MessengerMessage.find({ conversationId, sentAt: { $lte: after } }).sort({ sentAt: -1, _id: -1 }).limit(EARLIER).select(FIELDS).lean(),
  ]);
  if (!client) throw new Error("No Gemini key is saved");
  const answer = await client.chat.completions.create({
    model: FAST_MODELS[0],
    messages: reviewRequest(lines, earlier.reverse().map(toLine).filter((line) => line.text), conversation.memory),
    temperature: 0,
    response_format: { type: "json_object" },
  });
  const written = String(answer?.choices?.[0]?.message?.content ?? "");
  const review = readReview(written, lines);
  if (!review) throw new Error("The model gave no review");

  try {
    await MessengerReview.create({ conversationId, from: lines[0].at, to: lines[lines.length - 1].at, ...review });
  } catch (error: any) {
    // Another server read the same stretch.
    if (error?.code !== 11000) throw error;
  }
  const all = await MessengerReview.find({ conversationId }).sort({ from: 1 }).select("counts flags").lean();
  const conduct = conductOf(all as any);
  const memory = readMemory(readJson(written).memory, lines, conversation.memory);
  await done(upTo, conduct || memory ? { $set: { ...(conduct ? { conduct } : {}), ...(memory ? { memory } : {}) } } : {});
  pingInbox();
};

let restUntil = 0;
let busy = false;
const round = async () => {
  if (busy || Date.now() < restUntil) return;
  busy = true;
  try {
    // One after the other: a customer waiting for a reply goes first.
    for (const conversation of await due()) await reviewNext(conversation as any);
  } catch (error: any) {
    restUntil = Date.now() + REST_MS;
    console.error(`messenger: a chat was not reviewed (${error?.name ?? "Error"} ${error?.status ?? ""})`);
  } finally {
    busy = false;
  }
};

export const startMessengerReviews = () => {
  setInterval(() => void round(), EVERY_MS).unref();
};

const MAX_FLAGGED = 30;
const MAX_CUSTOMERS = 30;
const POLITE = 90;
const DIFFICULT = 60;

/** The part of the Messenger report about behaviour. */
export const conductReport = async (from: Date, to: Date) => {
  const wrote = await MessengerMessage.distinct("conversationId", { from: "customer", sentAt: { $gte: from, $lt: to } });
  const [reviews, customers] = await Promise.all([
    MessengerReview.find({ to: { $gte: from, $lt: to } }).sort({ to: 1 }).lean(),
    MessengerConversation.find({ _id: { $in: wrote } }).select("name psid conduct").lean(),
  ]);
  const flags = reviews
    .flatMap((r) => r.flags.map((f) => ({ ...f, conversationId: String(r.conversationId) })))
    .sort((a, b) => Number(b.at) - Number(a.at));
  // Staff's and the AI's first: those are the shop's to put right.
  const shown = [...flags.filter((f) => f.who !== "customer"), ...flags.filter((f) => f.who === "customer")].slice(0, MAX_FLAGGED);
  const [texts, names] = await Promise.all([
    MessengerMessage.find({ _id: { $in: shown.map((f) => f.messageId) } }).select("text heard").lean(),
    MessengerConversation.find({ _id: { $in: shown.map((f) => f.conversationId) } }).select("name psid").lean(),
  ]);
  const textOf = new Map(texts.map((m: any) => [String(m._id), String(m.text || m.heard || "").slice(0, 300)]));
  const customerOf = new Map(names.map((c) => [String(c._id), { name: c.name, psid: c.psid }]));

  const rated = customers.filter((c) => c.conduct);
  const count = (test: (rating: number) => boolean) => rated.filter((c) => test(c.conduct!.rating)).length;
  return {
    agents: agentConduct(reviews as any),
    flagged: shown.map(({ messageId, who, kind, at, conversationId }) => ({
      id: String(messageId),
      by: who === "customer" ? "customer" : who === "ai" ? "ai" : who === "page" ? "page" : "staff",
      adminName: who.startsWith("staff:") ? who.slice("staff:".length) : "",
      kind,
      at,
      conversationId,
      customer: customerOf.get(conversationId) ?? { name: "", psid: "" },
      text: textOf.get(String(messageId)) ?? "",
    })),
    flaggedTotal: flags.length,
    customers: {
      polite: count((r) => r >= POLITE),
      mixed: count((r) => r < POLITE && r >= DIFFICULT),
      difficult: count((r) => r < DIFFICULT),
      unrated: customers.length - rated.length,
      list: rated
        .sort((a, b) => a.conduct!.rating - b.conduct!.rating || b.conduct!.messages - a.conduct!.messages)
        .slice(0, MAX_CUSTOMERS)
        .map((c) => ({ id: String(c._id), name: c.name, psid: c.psid, ...c.conduct! })),
    },
  };
};
