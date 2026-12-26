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
const WEBHOOK_URL = `${(process.env.PUBLIC_API_URL || "https://api.bongoboti.com").replace(/\/+$/, "")}/v1/messenger/webhook`;
const WEBHOOK_FIELDS = "messages,messaging_postbacks,message_echoes";

type PageAccess = { pageId: string; pageToken: string };

/** Carries only Meta's code and wording: never the token or the request. */
export class MetaApiError extends Error {
  status?: number;
  code?: number;

  constructor(message: string, status?: number, code?: number) {
    super(message);
    this.name = "MetaApiError";
    this.status = status;
    this.code = code;
    Object.setPrototypeOf(this, MetaApiError.prototype);
  }
}

const toMetaError = (error: any) => {
  const said = error?.response?.data?.error;
  const text = typeof said?.message === "string" ? said.message.slice(0, 300) : "Meta did not answer";
  return new MetaApiError(text, error?.response?.status, Number(said?.code) || undefined);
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

export const buildCarousel = (cards: Card[], storefrontUrl: string, imageBaseUrl: string) => ({
  attachment: {
    type: "template",
    payload: {
      template_type: "generic",
      elements: cards.slice(0, MAX_CARDS).map((card) => {
        const url = `${storefrontUrl.replace(/\/+$/, "")}/product/${encodeURIComponent(card.slug)}`;
        const image = imageUrl(card.mainImageUrl, imageBaseUrl);
        return {
          title: fit(card.name),
          subtitle: fit(`৳${Math.round(card.discountPrice || card.price || 0).toLocaleString("en-US")}`),
          ...(image.startsWith("https://") ? { image_url: image } : {}),
          buttons: [{ type: "web_url", url, title: "View product" }],
        };
      }),
    },
  },
});

const send = async (c: PageAccess, psid: string, message: object): Promise<string> => {
  const data = await call("post", `${encodeURIComponent(c.pageId)}/messages`, c.pageToken, {
    recipient: { id: psid },
    messaging_type: "RESPONSE",
    message: { ...message, metadata: OWN_METADATA },
  });
  return String(data?.message_id ?? "");
};

export const sendText = (c: PageAccess, psid: string, text: string) => send(c, psid, { text });

export const sendCards = (c: PageAccess, psid: string, cards: Card[]) =>
  send(
    c,
    psid,
    buildCarousel(
      cards,
      process.env.STOREFRONT_URL || "https://bongoboti.com",
      process.env.PRODUCT_IMAGE_BASE_URL || "",
    ),
  );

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

export const testConnection = async (pageId: string, pageToken: string): Promise<{ pageName: string }> => {
  // A Page token answers "me" with its own Page, so a wrong pair is noticed.
  const data = await call("get", "me", pageToken, { fields: "id,name" });
  if (String(data?.id) !== pageId) {
    throw new MetaApiError("This token belongs to another Page or to a person, not to this Page ID.");
  }
  return { pageName: String(data?.name ?? "") };
};

/** Gives the Meta app our webhook address. Meta calls the address before it answers. */
export const registerWebhook = async (pageToken: string, appSecret: string, verifyToken: string): Promise<void> => {
  // "app" is the app that the token belongs to, so nobody has to look up its id.
  const app = await call("get", "app", pageToken, { fields: "id" });
  const appId = String(app?.id ?? "");
  if (!/^\d+$/.test(appId)) throw new MetaApiError("Meta did not say which app this token belongs to.");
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
