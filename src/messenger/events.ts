import { ORDER_PAYLOAD, OWN_METADATA } from "./metaApi";

export interface Attachment {
  type: string;
  url: string;
}

export interface IncomingEvent {
  /** "page": staff replied from Meta's own inbox. */
  kind: "customer" | "page";
  pageId: string;
  psid: string;
  mid: string;
  text: string;
  attachments: Attachment[];
  /** The message this one answers, when the customer used Reply. */
  replyToMid?: string;
  sentAt: Date;
}

/** A customer put an emoji on a message, or took it off again. */
export interface ReactionEvent {
  pageId: string;
  psid: string;
  /** The message it is on. */
  mid: string;
  /** Empty when taken off. */
  emoji: string;
  sentAt: Date;
}

/** The customer opened the chat: everything sent until then is seen. */
export interface ReadEvent {
  pageId: string;
  psid: string;
  sentAt: Date;
}

export const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Meta takes ordinary replies for 24 hours after the customer last wrote. */
export const canReply = (lastCustomerMessageAt: Date | undefined | null, now: Date): boolean =>
  Boolean(lastCustomerMessageAt) && now.getTime() - new Date(lastCustomerMessageAt!).getTime() < REPLY_WINDOW_MS;

const STAFF_WINDOW_MS = 7 * REPLY_WINDOW_MS;

/** A person may answer for seven days, with Meta's Human Agent tag. Never for what the AI or a timer sends: Meta restricts Pages for that. */
export const canStaffReply = (lastCustomerMessageAt: Date | undefined | null, now: Date): boolean =>
  Boolean(lastCustomerMessageAt) && now.getTime() - new Date(lastCustomerMessageAt!).getTime() < STAFF_WINDOW_MS;

const list = (value: unknown): any[] => (Array.isArray(value) ? value : []);
const text = (value: unknown) => (typeof value === "string" ? value : "");

/** Meta repeats a link the customer shared as a "fallback" attachment. */
const sharedLink = (a: any) => (a?.type === "fallback" ? text(a.url) || text(a.payload?.url) || text(a.title) : "");

/** "Order this: BB123 Name", from the button under a product card. */
const readPostback = (postback: any) => {
  const payload = text(postback?.payload);
  const title = text(postback?.title);
  return payload.startsWith(ORDER_PAYLOAD) ? `${title}: ${payload.slice(ORDER_PAYLOAD.length)}` : title;
};

const readText = (event: any) => {
  const written = text(event?.message?.text) || readPostback(event?.postback);
  const links = list(event?.message?.attachments).map(sharedLink).filter((link) => link && !written.includes(link));
  return [written, ...links].filter(Boolean).join("\n");
};

const readAttachments = (message: any): Attachment[] =>
  list(message?.attachments).filter((a) => !sharedLink(a)).map((a) => ({
    // A thumbs-up arrives as an "image" that has a sticker id.
    type: a?.payload?.sticker_id ? "sticker" : text(a?.type) || "file",
    url: text(a?.payload?.url),
  }));

const readOne = (event: any): IncomingEvent | null => {
  const sender = text(event?.sender?.id);
  const recipient = text(event?.recipient?.id);
  const message = event?.message;
  const mid = text(message?.mid) || text(event?.postback?.mid);
  const at = Number(event?.timestamp);
  if (!sender || !recipient || !mid || !Number.isFinite(at)) return null;
  const isEcho = Boolean(message?.is_echo);
  if (isEcho && message.metadata === OWN_METADATA) return null;
  return {
    kind: isEcho ? "page" : "customer",
    pageId: isEcho ? sender : recipient,
    psid: isEcho ? recipient : sender,
    mid,
    text: readText(event),
    attachments: readAttachments(message),
    ...(text(message?.reply_to?.mid) ? { replyToMid: text(message.reply_to.mid) } : {}),
    sentAt: new Date(at),
  };
};

const EMOJI: Record<string, string> = { smile: "😆", angry: "😠", sad: "😢", wow: "😮", love: "❤️", like: "👍", dislike: "👎" };

const readReaction = (event: any): ReactionEvent | null => {
  const [psid, pageId, mid] = [text(event?.sender?.id), text(event?.recipient?.id), text(event?.reaction?.mid)];
  const at = Number(event?.timestamp);
  if (!psid || !pageId || !mid || !Number.isFinite(at)) return null;
  const { action, emoji, reaction } = event.reaction;
  return { pageId, psid, mid, emoji: action === "react" ? text(emoji).slice(0, 16) || EMOJI[text(reaction)] || "👍" : "", sentAt: new Date(at) };
};

const readSeen = (event: any): ReadEvent | null => {
  const [psid, pageId] = [text(event?.sender?.id), text(event?.recipient?.id)];
  // Not the watermark: that is Meta's time of our last message, a moment before we saved it.
  const at = Number(event?.timestamp) || Number(event?.read?.watermark);
  return event?.read && psid && pageId && Number.isFinite(at) && at > 0 ? { pageId, psid, sentAt: new Date(at) } : null;
};

const readAll = <T extends { sentAt: Date }>(body: any, read: (event: any) => T | null): T[] =>
  body?.object !== "page"
    ? []
    : list(body.entry)
        .flatMap((entry) => list(entry?.messaging))
        .flatMap((event) => read(event) ?? [])
        .sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime());

/** The messages in a webhook call, oldest first. Receipts and reactions are left out. */
export const readEvents = (body: any): IncomingEvent[] => readAll(body, readOne);
export const readReads = (body: any): ReadEvent[] => readAll(body, readSeen);
export const readReactions = (body: any): ReactionEvent[] => readAll(body, readReaction);
