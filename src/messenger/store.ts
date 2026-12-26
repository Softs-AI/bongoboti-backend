import MessengerConversation from "../AdminModels/MessengerConversationModel";
import MessengerMessage from "../AdminModels/MessengerMessageModel";
import type { Card } from "../Utils/catalogueTools";
import { Attachment, IncomingEvent, REPLY_WINDOW_MS } from "./events";

const HISTORY = 30;
const PREVIEW_CHARS = 200;
/** After staff write, the AI keeps out this long. Then it answers again, so nobody is left waiting. */
const STAFF_PAUSE_MS = 60 * 60 * 1000;
export const pauseEnd = () => new Date(Date.now() + STAFF_PAUSE_MS);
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
          lastText: preview(text, attachments),
          ...(from === "page" ? { aiPausedUntil: pauseEnd(), needsHuman: false, humanReason: "" } : {}),
        },
        $max: {
          lastMessageAt: sentAt,
          ...(from === "customer" ? { lastCustomerMessageAt: sentAt } : { answeredUpTo: sentAt }),
        },
        ...(from === "customer" ? { $inc: { unreadCount: 1 } } : {}),
      },
    );
    return { conversationId, messageId: String(message._id), isNew: true, hasName: Boolean(conversation.name), pausedUntil: conversation.aiPausedUntil };
  } catch (error) {
    if (!isDuplicate(error)) throw error;
    const message = await MessengerMessage.findOne({ mid: event.mid }).select("_id").lean();
    return { conversationId, messageId: String(message?._id ?? ""), isNew: false, hasName: true, pausedUntil: conversation.aiPausedUntil };
  }
};

/** Saves something we sent. */
export const storeOutgoing = async (entry: {
  conversationId: string;
  mid: string;
  from: "ai" | "admin";
  text?: string;
  products?: Card[];
  attachments?: Attachment[];
  adminName?: string;
}) => {
  const { conversationId, mid, from, text = "", products = [], attachments = [], adminName = "" } = entry;
  const sentAt = new Date();
  await MessengerMessage.create({ conversationId, ...(mid ? { mid } : {}), from, text, products, attachments, adminName, sentAt });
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

const cardNote = (products: { id: string; slug: string; name: string }[]) =>
  products.map((p) => `${p.name} (id ${p.id}, slug ${p.slug})`).join("; ");

/** The last messages as the model reads them. Shown products keep their ids, so "this one" can be followed. */
export const historyFor = async (conversationId: string) => {
  const messages = await MessengerMessage.find({ conversationId }).sort({ sentAt: -1, _id: -1 }).limit(HISTORY).lean();
  const mids = messages.map((m) => m.replyToMid).filter((mid): mid is string => Boolean(mid));
  const answered = mids.length ? await MessengerMessage.find({ conversationId, mid: { $in: mids } }).lean() : [];
  const replyNote = (mid?: string) => {
    const to = mid && answered.find((m) => m.mid === mid);
    if (!to) return "";
    return `[in reply to: ${to.products.length ? `cards ${cardNote(to.products)}` : to.text.slice(0, 200)}]`;
  };
  return messages
    .reverse()
    .map((m) => ({
      role: m.from === "customer" ? ("user" as const) : ("assistant" as const),
      content: [
        replyNote(m.replyToMid),
        m.text.slice(0, 1000),
        ...(m.heard ? [m.heard] : m.attachments.map((a) => `[${a.type}]`)),
        ...(m.products.length ? [`[cards shown: ${cardNote(m.products)}]`] : []),
      ]
        .filter(Boolean)
        .join("\n"),
    }))
    .filter((m) => m.content);
};
