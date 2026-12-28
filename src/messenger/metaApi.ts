import axios from "axios";
import { createHmac, timingSafeEqual } from "crypto";
import type { Card } from "../Utils/catalogueTools";

const GRAPH_URL = `https://graph.facebook.com/${process.env.META_GRAPH_VERSION || "v27.0"}`;
const TIMEOUT_MS = 15_000;
const MAX_TEXT = 1900;
const MAX_CARDS = 10;
const MAX_CARD_TEXT = 80;
/** Comes back in Meta's echo, so our own messages are told apart from staff's. */
export const OWN_METADATA = "bongoboti";
export const ORDER_PAYLOAD = "order:";
const API_URL = (process.env.PUBLIC_API_URL || "https://api.bongoboti.com").replace(/\/+$/, "");
const WEBHOOK_URL = `${API_URL}/v1/messenger/webhook`;
const WEBHOOK_FIELDS = "messages,messaging_postbacks,message_echoes,message_reactions,message_reads";

type PageAccess = { pageId: string; pageToken: string };

/** Carries only Meta's code and wording: never the token or the request. */
export class MetaApiError extends Error {
  status?: number;
  code?: number;
  subcode?: number;
  /** How long until Meta takes messages again, when it says so. */
  retryInMs?: number;

  constructor(message: string, status?: number, code?: number, subcode?: number) {
    super(message);
    this.name = "MetaApiError";
    this.status = status;
    this.code = code;
    this.subcode = subcode;
    Object.setPrototypeOf(this, MetaApiError.prototype);
  }
}

/** Meta tells the minutes left in a header, for each kind of limit. */
export const waitToldBy = (header: unknown): number | undefined => {
  try {
    const limits: any[] = Object.values(JSON.parse(String(header))).flat();
    const minutes = limits
      .filter((limit) => limit?.type === "messenger" || limit?.type === "pages")
      .map((limit) => Number(limit.estimated_time_to_regain_access) || 0);
    const longest = Math.max(0, ...minutes);
    return longest ? longest * 60 * 1000 : undefined;
  } catch {
    return undefined;
  }
};

const toMetaError = (error: any) => {
  const said = error?.response?.data?.error;
  // The user message says what is wrong where the other one only says "no permission".
  const wording = [said?.error_user_msg, said?.message].find((text) => typeof text === "string" && text);
  const text = wording ? wording.slice(0, 300) : "Meta did not answer";
  const failure = new MetaApiError(text, error?.response?.status, Number(said?.code) || undefined, Number(said?.error_subcode) || undefined);
  failure.retryInMs = waitToldBy(error?.response?.headers?.["x-business-use-case-usage"]);
  return failure;
};

const call = async (method: "get" | "post", path: string, token: string, payload: object) => {
  try {
    const { data } = await axios.request({
      method,
      url: `${GRAPH_URL}/${path}`,
      ...(method === "get" ? { params: payload } : { data: payload }),
      headers: { Authorization: `Bearer ${token}` },
      timeout: TIMEOUT_MS,
    });
    return data;
  } catch (error) {
    throw toMetaError(error);
  }
};

export const isValidSignature = (rawBody: Buffer, header: unknown, appSecret: string): boolean => {
  if (typeof header !== "string" || !Buffer.isBuffer(rawBody)) return false;
  const expected = Buffer.from(`sha256=${createHmac("sha256", appSecret).update(rawBody).digest("hex")}`);
  const given = Buffer.from(header);
  return given.length === expected.length && timingSafeEqual(given, expected);
};

/** Pieces Meta accepts, cut at a line or word break where there is one. */
export const splitText = (text: string, max = MAX_TEXT): string[] => {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const window = rest.slice(0, max + 1);
    const at = Math.max(window.lastIndexOf("\n"), window.lastIndexOf(" "));
    const cut = at > 0 ? at : max;
    parts.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) parts.push(rest);
  return parts;
};

const fit = (text: string) => (text.length > MAX_CARD_TEXT ? `${text.slice(0, MAX_CARD_TEXT - 1)}…` : text);

const imageUrl = (key: string, base: string) =>
  !key || /^https?:\/\//.test(key) ? key : `${base.replace(/\/+$/, "")}/${key.replace(/^\/+/, "")}`;

/** Our own picture with the whole saree in a square (see cardPicture.ts), or the plain one for an unusual key. */
/** Meta keeps a picture by its address, so a new design needs a new number. */
const CARD_DESIGN = 3;
export const cardImage = (key: string, imageBaseUrl: string, kind: "" | "-order" | "-orders" = "") => {
  const own = /^products\/(\d{10,16})$/.exec(key)?.[1];
  return own ? `${API_URL}/v1/messenger/card/${own}${kind}.jpg?v=${CARD_DESIGN}` : imageUrl(key, imageBaseUrl);
};

/** An order as its card shows it. The amounts are the shop's own, never the model's. */
export interface OrderCard {
  /** The products, for the inbox and the AI's memory. */
  products: Card[];
  lines: { name: string; quantity: number }[];
  /** With delivery. */
  total: number;
  delivery: number;
}

const taka = (amount: number) => `৳${Math.round(amount).toLocaleString("en-US")}`;

export const buildOrderCard = (order: OrderCard, bangla: boolean, imageBaseUrl: string) => {
  const image = cardImage(order.products[0]?.mainImageUrl ?? "", imageBaseUrl, order.lines.length > 1 ? "-orders" : "-order");
  const items = order.lines.map((l) => `${l.quantity} x ${l.name}`).join(", ");
  const say = bangla
    ? { title: `মোট ${taka(order.total)} (ডেলিভারি ${taka(order.delivery)} সহ)`, buttons: ["সব ঠিক আছে", "ঠিকানা বদলাব", "অর্ডার বদলাব"] }
    : { title: `Mot ${taka(order.total)} (delivery ${taka(order.delivery)} shoho)`, buttons: ["Shob thik ache", "Thikana bodlabo", "Order bodlabo"] };
  return {
    attachment: {
      type: "template",
      payload: {
        template_type: "generic",
        image_aspect_ratio: "square",
        elements: [{
          title: fit(say.title),
          subtitle: fit(items),
          ...(image.startsWith("https://") ? { image_url: image } : {}),
          // The title comes back as the customer's message.
          buttons: say.buttons.map((title) => ({ type: "postback" as const, title, payload: "order-card" })),
        }],
      },
    },
  };
};

export const buildCarousel = (cards: Card[], storefrontUrl: string, imageBaseUrl: string) => ({
  attachment: {
    type: "template",
    payload: {
      template_type: "generic",
      image_aspect_ratio: "square",
      elements: cards.slice(0, MAX_CARDS).map((card) => {
        const url = `${storefrontUrl.replace(/\/+$/, "")}/product/${encodeURIComponent(card.slug)}`;
        const image = cardImage(card.mainImageUrl, imageBaseUrl);
        return {
          title: fit(card.name),
          subtitle: fit(`৳${Math.round(card.discountPrice || card.price || 0).toLocaleString("en-US")}`),
          ...(image.startsWith("https://") ? { image_url: image } : {}),
          buttons: [
            { type: "web_url" as const, url, title: "View product" },
            // Says which card the customer means; "this one" does not.
            { type: "postback" as const, title: "Order this", payload: `${ORDER_PAYLOAD}${card.id} ${card.name}`.slice(0, 900) },
          ],
        };
      }),
    },
  },
});

/** From this many messages of ours in an hour, cards share one message. */
const BUSY_CHAT = 12;
/** More cards than this share one message. */
const SEPARATE_CARDS = 2;

/**
 * One or two cards go out as a message each: phones show only the first card of
 * a carousel, and many customers never swipe. More would be a burst of messages
 * to one customer, and Meta limits those.
 */
export const cardMessages = <T>(products: T[], sentLastHour: number): T[][] =>
  products.length > SEPARATE_CARDS || sentLastHour >= BUSY_CHAT ? [products] : products.map((product) => [product]);

/** `byPerson`: a member of staff sends it later than 24 hours. Meta allows this tag for nothing else. */
const messageKind = (byPerson: boolean) =>
  byPerson ? { messaging_type: "MESSAGE_TAG", tag: "HUMAN_AGENT" } : { messaging_type: "RESPONSE" };

const send = async (c: PageAccess, psid: string, message: object, byPerson = false): Promise<string> => {
  const data = await call("post", `${encodeURIComponent(c.pageId)}/messages`, c.pageToken, {
    recipient: { id: psid },
    ...messageKind(byPerson),
    message: { ...message, metadata: OWN_METADATA },
  });
  return String(data?.message_id ?? "");
};

/** The file goes along with the request, so it needs no public address. */
export const sendFile = async (
  c: PageAccess,
  psid: string,
  file: { type: "image" | "audio"; mimeType: string; name: string; data: Buffer },
  byPerson = false,
): Promise<string> => {
  const form = new FormData();
  form.append("recipient", JSON.stringify({ id: psid }));
  for (const [key, value] of Object.entries(messageKind(byPerson))) form.append(key, value);
  form.append("message", JSON.stringify({ attachment: { type: file.type, payload: {} }, metadata: OWN_METADATA }));
  form.append("filedata", new Blob([new Uint8Array(file.data)], { type: file.mimeType }), file.name);
  const data = await call("post", `${encodeURIComponent(c.pageId)}/messages`, c.pageToken, form);
  return String(data?.message_id ?? "");
};

/** A message with fixed wording that Meta approved: the only automatic kind it takes after 24 hours. {{1}} becomes `value`. */
export const sendTemplate = async (c: PageAccess, psid: string, template: { name: string; language: string }, value: string): Promise<string> => {
  const data = await call("post", `${encodeURIComponent(c.pageId)}/messages`, c.pageToken, {
    recipient: { id: psid },
    messaging_type: "UTILITY",
    message: {
      template: {
        name: template.name,
        language: { code: template.language },
        components: [{ type: "body", parameters: [{ type: "text", text: value }] }],
      },
    },
  });
  return String(data?.message_id ?? "");
};

/** Needs the permission page_utility_messaging. Returns Meta's answer, such as APPROVED. */
export const createTemplate = async (c: PageAccess, template: { name: string; language: string; text: string }): Promise<string> => {
  const data = await call("post", `${encodeURIComponent(c.pageId)}/message_templates`, c.pageToken, {
    name: template.name,
    language: template.language,
    category: "UTILITY",
    components: [{ type: "BODY", text: template.text, example: { body_text: [["BB-000123"]] } }],
  });
  return String(data?.status ?? "");
};

export const sendText = (c: PageAccess, psid: string, text: string, byPerson = false) => send(c, psid, { text }, byPerson);

const STOREFRONT = process.env.STOREFRONT_URL || "https://bongoboti.com";
const IMAGE_BASE = process.env.PRODUCT_IMAGE_BASE_URL || "";

/** Meta's docs no longer name the square shape, so without it the card must still go out. */
const sendSquare = async (c: PageAccess, psid: string, message: { attachment: { type: string; payload: any } }) => {
  try {
    return await send(c, psid, message);
  } catch (error: any) {
    // 100: a parameter was refused, so nothing was sent.
    if (error?.code !== 100) throw error;
    const { image_aspect_ratio: _shape, ...payload } = message.attachment.payload;
    return send(c, psid, { attachment: { ...message.attachment, payload } });
  }
};

export const sendCards = (c: PageAccess, psid: string, cards: Card[]) =>
  sendSquare(c, psid, buildCarousel(cards, STOREFRONT, IMAGE_BASE));

export const sendOrderCard = (c: PageAccess, psid: string, order: OrderCard, bangla: boolean) =>
  sendSquare(c, psid, buildOrderCard(order, bangla, IMAGE_BASE));

/** Only a nicety, so a failure is ignored. */
export const sendTyping = async (c: PageAccess, psid: string): Promise<void> => {
  await call("post", `${encodeURIComponent(c.pageId)}/messages`, c.pageToken, {
    recipient: { id: psid },
    sender_action: "typing_on",
  }).catch(() => undefined);
};

/** "" when Meta does not share it: that needs Advanced Access. */
export const fetchProfileName = async (c: PageAccess, psid: string): Promise<string> => {
  try {
    const data = await call("get", encodeURIComponent(psid), c.pageToken, { fields: "first_name,last_name" });
    return [data?.first_name, data?.last_name].filter((v) => typeof v === "string").join(" ").trim().slice(0, 100);
  } catch {
    return "";
  }
};

type AppAccess = PageAccess & { appId: string; appSecret: string };

/**
 * Asks Meta what the token is. Reading the Page itself would need
 * pages_read_engagement, a permission that answering messages does not.
 */
export const testConnection = async (c: AppAccess): Promise<{ pageName: string; maySubscribe: boolean }> => {
  const answer = await call("get", "debug_token", `${c.appId}|${c.appSecret}`, { input_token: c.pageToken });
  const token = answer?.data ?? {};
  if (!token.is_valid) {
    throw new MetaApiError(String(token.error?.message ?? "The Page token is not valid.").slice(0, 300));
  }
  if (token.profile_id && String(token.profile_id) !== c.pageId) {
    throw new MetaApiError("This token belongs to another Page, not to this Page ID.");
  }
  const scopes: string[] = token.scopes ?? [];
  if (!scopes.includes("pages_messaging")) {
    throw new MetaApiError("The Page token lacks a permission: pages_messaging.");
  }
  // The name is only for show, and not every token may read it.
  const page = await call("get", "me", c.pageToken, { fields: "name" }).catch(() => undefined);
  return {
    pageName: String(page?.name ?? ""),
    // Tokens from the app dashboard come without this one. Then the Page is
    // subscribed in the dashboard instead.
    maySubscribe: scopes.includes("pages_manage_metadata"),
  };
};

/** Gives the Meta app our webhook address. Meta calls the address before it answers. */
export const registerWebhook = async (appId: string, appSecret: string, verifyToken: string): Promise<void> => {
  await call("post", `${appId}/subscriptions`, `${appId}|${appSecret}`, {
    object: "page",
    callback_url: WEBHOOK_URL,
    verify_token: verifyToken,
    fields: WEBHOOK_FIELDS,
  });
};

/** Tells Meta to send this Page's messages to our webhook. */
export const subscribePage = async (c: PageAccess): Promise<void> => {
  await call("post", `${encodeURIComponent(c.pageId)}/subscribed_apps`, c.pageToken, {
    subscribed_fields: WEBHOOK_FIELDS,
  });
};
