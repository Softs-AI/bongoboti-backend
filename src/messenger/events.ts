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

export const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Meta takes ordinary replies for 24 hours after the customer last wrote. */
export const canReply = (lastCustomerMessageAt: Date | undefined | null, now: Date): boolean =>
  Boolean(lastCustomerMessageAt) && now.getTime() - new Date(lastCustomerMessageAt!).getTime() < REPLY_WINDOW_MS;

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

/** The messages in a webhook call, oldest first. Receipts and reactions are left out. */
export const readEvents = (body: any): IncomingEvent[] =>
  body?.object !== "page"
    ? []
    : list(body.entry)
        .flatMap((entry) => list(entry?.messaging))
        .map(readOne)
        .filter((event): event is IncomingEvent => event !== null)
        .sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime());
