import MessengerConversation from "../AdminModels/MessengerConversationModel";
import MessengerMessage, { MessengerMessageDocument } from "../AdminModels/MessengerMessageModel";
import type { Card } from "../Utils/catalogueTools";
import { closeCase } from "./cases";
import type { ShownBefore } from "./memory";
import { Attachment, IncomingEvent, ReactionEvent, ReadEvent, REPLY_WINDOW_MS } from "./events";

const HISTORY = 40;
const PREVIEW_CHARS = 200;
/** After staff write, the AI keeps out this long. Then it answers again, so nobody is left waiting. */
const STAFF_PAUSE_MS = 10 * 60 * 1000;
export const pauseEnd = () => new Date(Date.now() + STAFF_PAUSE_MS);
/** Marks the customer message that stands for a reaction. */
const REACTION_MID = "reaction:";
const isReaction = (mid?: string) => Boolean(mid?.startsWith(REACTION_MID));
const isDuplicate = (error: any) => error?.code === 11000;

const preview = (text: string, attachments: Attachment[] = [], products: unknown[] = []) =>
  text.slice(0, PREVIEW_CHARS) || (attachments[0] ? `[${attachments[0].type}]` : products.length ? "[products]" : "");

const findOrCreateConversation = async (pageId: string, psid: string) => {
  const upsert = () =>
    MessengerConversation.findOneAndUpdate({ pageId, psid }, { $setOnInsert: { pageId, psid } }, {
      upsert: true, new: true, setDefaultsOnInsert: true,
    });
  // Two first messages at once: the loser finds what the winner made.
  return upsert().catch((error) => {
    if (isDuplicate(error)) return upsert();
    throw error;
  });
};

/**
 * Saves a message from the webhook. A repeated delivery is not saved again, but
 * its ids still come back, so a reply that was not queued the first time is.
 */
export const storeEvent = async (event: IncomingEvent) => {
  const conversation = await findOrCreateConversation(event.pageId, event.psid);
  const conversationId = String(conversation._id);
  try {
    const { mid, text, attachments, sentAt, replyToMid, kind: from } = event;
    const message = await MessengerMessage.create({ conversationId, mid, from, text, attachments, replyToMid, sentAt });
    await MessengerConversation.updateOne(
      { _id: conversationId },
      {
        $set: {
          lastText: isReaction(mid) ? `Reacted ${text}` : preview(text, attachments),
          ...(from === "page" ? { aiPausedUntil: pauseEnd(), needsHuman: false, humanReason: "" } : {}),
        },
        $max: {
          lastMessageAt: sentAt,
          ...(from === "customer" ? { lastCustomerMessageAt: sentAt } : { answeredUpTo: sentAt }),
        },
        ...(from === "customer" ? { $inc: { unreadCount: 1 } } : {}),
      },
    );
    if (from === "page") await closeCase(conversationId, "Facebook inbox");
    return { conversationId, messageId: String(message._id), isNew: true, hasName: Boolean(conversation.name), pausedUntil: conversation.aiPausedUntil };
  } catch (error) {
    if (!isDuplicate(error)) throw error;
    const message = await MessengerMessage.findOne({ mid: event.mid }).select("_id").lean();
    return { conversationId, messageId: String(message?._id ?? ""), isNew: false, hasName: true, pausedUntil: conversation.aiPausedUntil };
  }
};

/**
 * Whether a reaction says something that a shop assistant would answer: it is
 * on a product or a photo, on the question we just asked, or it is a bad one.
 * A heart on "thank you" is not.
 */
export const wantsAnswer = (
  emoji: string,
  on: { from: string; text: string; products: unknown[]; attachments: unknown[] },
  isLatest: boolean,
): boolean => {
  if (!emoji || on.from === "customer") return false;
  if (/[👎😠😡😢😭]/u.test(emoji)) return true;
  return Boolean(on.products.length || on.attachments.length) || (isLatest && /[?？]/.test(on.text));
};

/**
 * Notes a reaction on its message. One that wants an answer comes back as a
 * customer message, once for each message reacted to.
 */
export const storeReaction = async ({ pageId, psid, mid, emoji, sentAt }: ReactionEvent) => {
  const conversation = await MessengerConversation.findOne({ pageId, psid }).select("_id").lean();
  if (!conversation) return null;
  const on = await MessengerMessage.findOneAndUpdate(
    { conversationId: conversation._id, mid },
    emoji ? { $set: { reaction: emoji } } : { $unset: { reaction: 1 } },
  ).lean();
  if (!on || !emoji) return null;
  const isLatest = !(await MessengerMessage.exists({ conversationId: conversation._id, sentAt: { $gt: on.sentAt }, mid: { $ne: `${REACTION_MID}${mid}` } }));
  if (!wantsAnswer(emoji, on, isLatest)) return null;
  return storeEvent({ kind: "customer", pageId, psid, mid: `${REACTION_MID}${mid}`, text: emoji, attachments: [], replyToMid: mid, sentAt });
};

export const storeRead = async ({ pageId, psid, sentAt }: ReadEvent) => {
  await MessengerConversation.updateOne({ pageId, psid }, { $max: { customerReadAt: sentAt } });
};

/** Saves something we sent. */
export const storeOutgoing = async (entry: {
  conversationId: string;
  mid: string;
  from: "ai" | "admin";
  text?: string;
  products?: Card[];
  attachments?: Attachment[];
  /** What the attachments show, for the AI's memory. */
  heard?: string;
  adminName?: string;
}) => {
  const { conversationId, mid, from, text = "", products = [], attachments = [], heard, adminName = "" } = entry;
  const sentAt = new Date();
  await MessengerMessage.create({ conversationId, ...(mid ? { mid } : {}), from, text, products, attachments, ...(heard ? { heard } : {}), adminName, sentAt });
  await MessengerConversation.updateOne(
    { _id: conversationId },
    { $set: { lastText: preview(text, attachments, products) }, $max: { lastMessageAt: sentAt } },
  );
};

/** Customer messages nobody has dealt with yet, oldest first. */
export const unansweredMessages = async (conversationId: string) => {
  const conversation = await MessengerConversation.findById(conversationId).select("answeredUpTo").lean();
  const messages = await MessengerMessage.find({
    conversationId,
    from: "customer",
    // Older ones can't be replied to any more.
    sentAt: { $gt: new Date(Math.max(Number(conversation?.answeredUpTo ?? 0), Date.now() - REPLY_WINDOW_MS)) },
  })
    .sort({ sentAt: 1, _id: 1 })
    .lean();
  return messages.map((m) => ({ id: String(m._id), text: m.text, attachments: m.attachments, heard: m.heard }));
};

/** Tries again after a customer has waited this long, and gives up after two hours. */
const RESCUE_AFTER_MS = [3, 10, 30].map((minutes) => minutes * 60 * 1000);
const RESCUE_UNTIL_MS = 2 * 60 * 60 * 1000;

/** Which try is due for somebody waiting since then, from 1. 0: none. */
export const rescueTry = (since: number, now: number): number =>
  now - since > RESCUE_UNTIL_MS ? 0 : RESCUE_AFTER_MS.filter((after) => now - since >= after).length;

/** Customers the AI should have answered: their job was lost, failed, or came while staff were writing. */
export const forgottenConversations = async (now = Date.now()) => {
  const conversations = await MessengerConversation.find({
    aiOn: true,
    lastMessageAt: { $gte: new Date(now - RESCUE_UNTIL_MS - STAFF_PAUSE_MS) },
    $expr: { $gt: ["$lastCustomerMessageAt", { $ifNull: ["$answeredUpTo", new Date(0)] }] },
  })
    .select("lastCustomerMessageAt aiPausedUntil")
    .lean();
  return conversations
    .map((c) => ({
      conversationId: String(c._id),
      // While paused this is in the future, so no try is due.
      attempt: rescueTry(Math.max(Number(c.lastCustomerMessageAt), Number(c.aiPausedUntil ?? 0)), now),
    }))
    .filter((c) => c.attempt > 0);
};

/** Customers who can still be answered and wait for the AI, the latest first. */
export const waitingConversations = async (now = Date.now()): Promise<string[]> => {
  const conversations = await MessengerConversation.find({
    aiOn: true,
    // While staff are writing the AI keeps out; forgottenConversations looks after these.
    aiPausedUntil: { $not: { $gt: new Date(now) } },
    lastCustomerMessageAt: { $gt: new Date(now - REPLY_WINDOW_MS) },
    $expr: { $gt: ["$lastCustomerMessageAt", { $ifNull: ["$answeredUpTo", new Date(0)] }] },
  })
    .sort({ lastCustomerMessageAt: -1 })
    .select("_id")
    .lean();
  return conversations.map((c) => String(c._id));
};

export const markAnswered = async (conversationId: string, messageId: string) => {
  const message = await MessengerMessage.findById(messageId).select("sentAt").lean();
  if (message) await MessengerConversation.updateOne({ _id: conversationId }, { $max: { answeredUpTo: message.sentAt } });
};

export const aiRepliesLastHour = (conversationId: string) =>
  MessengerMessage.countDocuments({
    conversationId,
    from: "ai",
    text: { $ne: "" },
    sentAt: { $gt: new Date(Date.now() - 60 * 60 * 1000) },
  });

/** Everything the AI sent, each card too. */
export const aiMessagesLastHour = (conversationId: string) =>
  MessengerMessage.countDocuments({ conversationId, from: "ai", sentAt: { $gt: new Date(Date.now() - 60 * 60 * 1000) } });

const MAX_QUOTE = 160;

/** What the inbox shows of the message that another one answers. */
export const quoteOf = (m: Pick<MessengerMessageDocument, "from" | "adminName" | "text" | "attachments" | "products"> & { _id: unknown }) => ({
  id: String(m._id),
  from: m.from,
  adminName: m.adminName,
  text: (m.text || m.products.map((p) => p.name).join(", ")).slice(0, MAX_QUOTE),
  file: m.attachments[0]?.type ?? "",
  image: m.products[0]?.mainImageUrl || (m.attachments[0]?.type === "image" ? m.attachments[0].url : ""),
});

/** Adds to each message what it answers, and whether it is a reaction. */
export const withQuotes = async <T extends { mid?: string; replyToMid?: string }>(conversationId: string, messages: T[]) => {
  const mids = messages.map((m) => m.replyToMid).filter((mid): mid is string => Boolean(mid));
  const answered = mids.length ? await MessengerMessage.find({ conversationId, mid: { $in: mids } }).lean() : [];
  return messages.map((message) => {
    const to = message.replyToMid && answered.find((m) => m.mid === message.replyToMid);
    return { ...message, ...(to ? { replyTo: quoteOf(to) } : {}), ...(isReaction(message.mid) ? { isReaction: true } : {}) };
  });
};

const cardNote = (products: { id: string; slug: string; name: string; price?: number; discountPrice?: number }[]) =>
  products.map((p) => `${p.name} (id ${p.id}, slug ${p.slug}, ${p.discountPrice || p.price} BDT)`).join("; ");

const SHOWN_BEFORE = 10;

/** Products from before the messages that historyFor gives, the latest first, so "the one you showed me" can be found. */
export const shownBefore = async (conversationId: string): Promise<ShownBefore[]> => {
  const [oldest] = await MessengerMessage.find({ conversationId }).sort({ sentAt: -1, _id: -1 }).skip(HISTORY - 1).limit(1).select("sentAt").lean();
  if (!oldest) return [];
  const messages = await MessengerMessage.find({ conversationId, sentAt: { $lt: oldest.sentAt }, "products.0": { $exists: true } })
    .sort({ sentAt: -1 })
    .limit(SHOWN_BEFORE * 3)
    .select("products sentAt")
    .lean();
  const found = new Map<string, ShownBefore>();
  for (const { products, sentAt } of messages) {
    for (const { id, slug, name } of products) if (!found.has(id)) found.set(id, { id, slug, name, at: sentAt });
  }
  return [...found.values()].slice(0, SHOWN_BEFORE);
};

/** A reply is sent within this, cards and photos too. After a crash the next one may go on then. */
const SENDING_MS = 60 * 1000;
const LOOK_AGAIN_MS = 400;

/** Waits until no other reply to this customer is being sent. Returns how to let the next one go. */
export const claimSending = async (conversationId: string, by: string): Promise<() => Promise<void>> => {
  for (;;) {
    const now = Date.now();
    const { modifiedCount } = await MessengerConversation.updateOne(
      { _id: conversationId, $or: [{ sending: null }, { "sending.until": { $lte: new Date(now) } }] },
      { $set: { sending: { by, until: new Date(now + SENDING_MS) } } },
      { timestamps: false },
    );
    if (modifiedCount) break;
    // Deleted meanwhile: nobody to wait for, and sending will say so.
    if (!(await MessengerConversation.exists({ _id: conversationId }))) break;
    await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS));
  }
  return async () => {
    await MessengerConversation.updateOne({ _id: conversationId, "sending.by": by }, { $unset: { sending: 1 } }, { timestamps: false }).catch(() => undefined);
  };
};

const LONG_PAUSE_MS = 3 * 60 * 60 * 1000;

/** When a message came after a long pause, so that "yesterday" means something. Exported for tests. */
export const timeNote = (at: Date, before?: Date): string =>
  before && Number(at) - Number(before) < LONG_PAUSE_MS
    ? ""
    : `[written ${new Date(at).toLocaleString("sv-SE", { timeZone: "Asia/Dhaka", dateStyle: "short", timeStyle: "short" })}]`;

/** The last messages as the model reads them. Shown products keep their ids, so "this one" can be followed. */
export const historyFor = async (conversationId: string) => {
  const messages = await MessengerMessage.find({ conversationId }).sort({ sentAt: -1, _id: -1 }).limit(HISTORY).lean();
  const mids = messages.map((m) => m.replyToMid).filter((mid): mid is string => Boolean(mid));
  const answered = mids.length ? await MessengerMessage.find({ conversationId, mid: { $in: mids } }).lean() : [];
  const replyNote = (mid?: string) => {
    const to = mid && answered.find((m) => m.mid === mid);
    if (!to) return "";
    const said = to.products.length
      ? `cards ${cardNote(to.products)}`
      : (to.text || to.heard || to.attachments.map((a) => a.type).join(", ")).slice(0, 900);
    // The brackets of a note inside the note would end it early.
    return `[in reply to${to.from === "customer" ? " their own message" : ""}: ${said.replace(/[[\]]/g, "")}]`;
  };
  return messages
    .reverse()
    .map((m, i, all) => ({
      role: m.from === "customer" ? ("user" as const) : ("assistant" as const),
      content: [
        m.from === "customer" ? timeNote(m.sentAt, all[i - 1]?.sentAt) : "",
        replyNote(m.replyToMid),
        isReaction(m.mid) ? `[reacted to it with ${m.text}]` : m.text.slice(0, m.from === "customer" ? 1000 : 2000),
        ...(m.heard ? [m.heard] : m.attachments.map((a) => `[${a.type}]`)),
        ...(m.products.length ? [`[cards shown: ${cardNote(m.products)}]`] : []),
        ...(m.reaction ? [`[the customer reacted to this with ${m.reaction}]`] : []),
      ]
        .filter(Boolean)
        .join("\n"),
    }))
    .filter((m) => m.content);
};
