import axios, { AxiosRequestConfig } from "axios";
import { createHmac, timingSafeEqual } from "crypto";

/** The integration API of the call engine (soft-calling-backend). */
const ENGINE_URL = (process.env.CALL_ENGINE_URL || "https://soft-calling-api.softs.ai/api/v1").replace(/\/+$/, "");
const PUBLIC_API_URL = (process.env.PUBLIC_API_URL || "https://api.bongoboti.com").replace(/\/+$/, "");
export const CALL_WEBHOOK_URL = `${PUBLIC_API_URL}/v1/calls/webhook`;

/** The message is safe to show: it never holds the key. */
export class CallEngineError extends Error {}

const request = async (apiKey: string, config: AxiosRequestConfig) => {
  try {
    const { data } = await axios.request({
      baseURL: `${ENGINE_URL}/integration`,
      timeout: 20_000,
      headers: { "X-API-Key": apiKey },
      ...config,
    });
    return data;
  } catch (error: any) {
    const said = error?.response?.data?.error;
    throw new CallEngineError(typeof said === "string" ? said.slice(0, 200) : "The call engine did not answer.");
  }
};

/** Checks the key and has call results sent here. */
export const connectEngine = async (apiKey: string): Promise<{ accountName: string; webhookSecret: string }> => {
  const me = await request(apiKey, { method: "GET", url: "/me" });
  const scopes: unknown[] = Array.isArray(me?.scopes) ? me.scopes : [];
  const missing = ["calls", "webhooks"].filter((s) => !scopes.includes(s));
  if (missing.length) throw new CallEngineError(`This key lacks a permission: ${missing.join(", ")}.`);
  const hook = await request(apiKey, { method: "PUT", url: "/webhook", data: { url: CALL_WEBHOOK_URL, rotate_secret: true } });
  if (typeof hook?.secret !== "string" || !hook.secret) throw new CallEngineError("The call engine gave no webhook secret.");
  return { accountName: String(me.business_name ?? ""), webhookSecret: hook.secret };
};

export interface EngineOrder {
  phone: string;
  order_id: string;
  business_name: string;
  customer_name: string;
  items: string[];
  amount_due: number;
  delivery_note: string;
  agent_gender: "FEMALE" | "MALE";
  gemini_api_key: string;
}

export const placeCall = (apiKey: string, order: EngineOrder) =>
  request(apiKey, { method: "POST", url: "/confirmation-calls", data: order });

const TOLERANCE_S = 10 * 60;

/** The header is "t=<unix>,v1=<hex>" over "<unix>.<body>". */
export const isFromEngine = (body: unknown, header: unknown, secret: string, now = Date.now()): boolean => {
  if (!secret || !Buffer.isBuffer(body) || typeof header !== "string") return false;
  const [, t, v1] = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(header) ?? [];
  if (!t || Math.abs(now / 1000 - Number(t)) > TOLERANCE_S) return false;
  const expected = createHmac("sha256", secret).update(`${t}.`).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(v1, "hex"));
};
