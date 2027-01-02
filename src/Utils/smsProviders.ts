import { randomBytes } from "crypto";
import { isIPv4 } from "net";
import { normaliseBdPhone } from "./phoneNumber";

export type SmsValues = Record<string, string>;

export interface SmsField {
  key: string;
  label: string;
  type?: "text" | "textarea" | "select";
  /** Stored encrypted and never sent back. */
  secret?: boolean;
  required?: boolean;
  helper?: string;
  placeholder?: string;
  options?: { value: string; label: string }[];
  /** Used until something else is saved. */
  initial?: string;
  /** The address of the gateway. It must be a public one. */
  url?: boolean;
}

export interface SmsRequest {
  method: "GET" | "POST";
  url: string;
  params?: Record<string, string>;
  /** An object is sent as JSON, URLSearchParams as a form. */
  data?: unknown;
  headers?: Record<string, string>;
}

/**
 * "refused" only when the gateway surely did not send it: such a message may be
 * tried again. "unclear" may have gone out.
 */
export interface SmsVerdict {
  outcome: "sent" | "refused" | "unclear";
  code?: string;
  text?: string;
  messageId?: string;
}

export interface SmsProvider {
  id: string;
  label: string;
  /** Where to find the account's details. */
  hint: string;
  fields: SmsField[];
  /** `isCode` marks a one-time code, for gateways with a separate route for those. */
  send: (values: SmsValues, phone: string, message: string, isCode?: boolean) => SmsRequest;
  /** `reply` is the parsed JSON, else the text. */
  read: (reply: any, values: SmsValues) => SmsVerdict;
  balance?: { request: (values: SmsValues) => SmsRequest; read: (reply: any) => unknown };
}

const form = (fields: Record<string, string>) => new URLSearchParams(fields);

/** 8801XXXXXXXXX, which most gateways ask for. Other numbers stay as they are. */
const with880 = (phone: string) => {
  const local = normaliseBdPhone(phone);
  return local ? `88${local}` : phone;
};

/** A reply with a code: one code means sent, any other means refused. */
const byCode = (code: unknown, sent: string, text: unknown, messageId?: unknown): SmsVerdict =>
  code === undefined || code === null || code === ""
    ? { outcome: "unclear" }
    : {
        outcome: String(code) === sent ? "sent" : "refused",
        code: String(code),
        text: text ? String(text) : undefined,
        messageId: messageId ? String(messageId) : undefined,
      };

const API_KEY: SmsField = { key: "apiKey", label: "API key", secret: true, required: true };
const SENDER: SmsField = { key: "senderId", label: "Sender ID", required: true, helper: "The approved name or number customers see." };

const ELITBUZZ_ERRORS: Record<string, string> = {
  "1002": "The sender ID was not found.",
  "1003": "The API key was not found.",
  "1007": "The SMS balance is too low.",
  "1011": "The API key was not accepted.",
  "1012": "The phone number is not valid.",
};

const PLACEHOLDERS = /\{(phone|message|key|secret|sender)\}/g;

const fill = (template: unknown, values: SmsValues): any => {
  if (typeof template === "string") return template.replace(PLACEHOLDERS, (_all, name) => values[name] ?? "");
  if (Array.isArray(template)) return template.map((item) => fill(item, values));
  if (template && typeof template === "object") {
    return Object.fromEntries(Object.entries(template).map(([key, value]) => [key, fill(value, values)]));
  }
  return template;
};

/** "name=value" or "Name: value" lines. */
const readLines = (text: string, separator: "=" | ":") =>
  Object.fromEntries(
    text
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const at = line.indexOf(separator);
        return at < 1 ? [line, ""] : [line.slice(0, at).trim(), line.slice(at + 1).trim()];
      }),
  );

const readBody = (values: SmsValues): Record<string, unknown> => {
  const text = values.params ?? "";
  return values.method === "json" && text.trim().startsWith("{") ? JSON.parse(text) : readLines(text, "=");
};

export const SMS_PROVIDERS: SmsProvider[] = [
  {
    id: "reve",
    label: "REVE SMS",
    hint: "The key and secret are in your REVE SMS panel.",
    fields: [
      API_KEY,
      { key: "apiSecret", label: "API secret", secret: true, required: true },
      SENDER,
      { key: "balanceAccount", label: "Balance account", initial: "softs.ai", helper: "Your client name at the gateway. The balance is looked up by it." },
    ],
    send: (v, phone, message) => ({
      method: "GET",
      url: "https://smpp.revesms.com:7790/sendtext",
      params: { apikey: v.apiKey, secretkey: v.apiSecret, callerID: v.senderId, toUser: phone, messageContent: message },
    }),
    // It answers HTTP 200 even when it refuses: only Status "0" is queued.
    read: (reply) => byCode(reply?.Status, "0", reply?.Text, reply?.Message_ID),
    balance: {
      request: (v) => ({ method: "GET", url: "https://smpp.revesms.com/sms/smsConfiguration/smsClientBalance.jsp", params: { client: v.balanceAccount } }),
      read: (reply) => reply?.Balance,
    },
  },
  {
    id: "elitbuzz",
    label: "ElitBuzz",
    hint: "The API key is on the Developer or API page of your ElitBuzz panel.",
    fields: [
      API_KEY,
      SENDER,
      {
        key: "baseUrl",
        label: "Panel address",
        required: true,
        url: true,
        initial: "https://msg.elitbuzz-bd.com",
        helper: "Change it if your panel opens at another address.",
      },
    ],
    send: (v, phone, message) => ({
      method: "POST",
      url: `${v.baseUrl.replace(/\/+$/, "")}/smsapi`,
      data: form({ api_key: v.apiKey, type: /[^\x00-\x7f]/.test(message) ? "unicode" : "text", contacts: with880(phone), senderid: v.senderId, msg: message }),
    }),
    // Plain text: "SMS SUBMITTED: ID - ..." or only an error number.
    read: (reply) => {
      const text = String(reply ?? "").trim();
      if (/SMS SUBMITTED/i.test(text)) return { outcome: "sent", messageId: /ID\s*-\s*(\S+)/i.exec(text)?.[1] };
      const code = /^(?:error\D*)?(1\d{3})\b/i.exec(text)?.[1];
      return code ? { outcome: "refused", code, text: ELITBUZZ_ERRORS[code] } : { outcome: "unclear" };
    },
    balance: {
      request: (v) => ({ method: "GET", url: `${v.baseUrl.replace(/\/+$/, "")}/miscapi/${encodeURIComponent(v.apiKey)}/getBalance` }),
      read: (reply) => reply,
    },
  },
  {
    id: "bulksmsbd",
    label: "BulkSMSBD",
    hint: "The API key is in your bulksmsbd.net panel. The gateway may ask you to allow your server's IP address there.",
    fields: [API_KEY, SENDER],
    send: (v, phone, message) => ({
      method: "POST",
      url: "https://bulksmsbd.net/api/smsapi",
      data: form({ api_key: v.apiKey, type: "text", number: with880(phone), senderid: v.senderId, message }),
    }),
    read: (reply) => byCode(reply?.response_code, "202", reply?.error_message || reply?.success_message, reply?.message_id),
    balance: {
      request: (v) => ({ method: "GET", url: "https://bulksmsbd.net/api/getBalanceApi", params: { api_key: v.apiKey } }),
      read: (reply) => reply?.balance,
    },
  },
  {
    id: "alpha",
    label: "Alpha SMS (sms.net.bd)",
    hint: "The API key is on the API page of your sms.net.bd panel.",
    fields: [API_KEY, { ...SENDER, required: false, helper: "Only if you have an approved one." }],
    send: (v, phone, message) => ({
      method: "POST",
      url: "https://api.sms.net.bd/sendsms",
      data: form({ api_key: v.apiKey, msg: message, to: with880(phone), ...(v.senderId ? { sender_id: v.senderId } : {}) }),
    }),
    read: (reply) => byCode(reply?.error, "0", reply?.msg, reply?.data?.request_id),
    balance: {
      request: (v) => ({ method: "GET", url: "https://api.sms.net.bd/user/balance/", params: { api_key: v.apiKey } }),
      read: (reply) => reply?.data?.balance,
    },
  },
  {
    id: "mimsms",
    label: "MiMSMS",
    hint: "The user name is the email you sign in to the MiMSMS panel with.",
    fields: [{ key: "userName", label: "User name", required: true, placeholder: "you@example.com" }, API_KEY, SENDER],
    send: (v, phone, message) => ({
      method: "POST",
      url: "https://api.mimsms.com/api/SmsSending/SMS",
      data: {
        UserName: v.userName,
        Apikey: v.apiKey,
        MobileNumber: with880(phone),
        CampaignId: "null",
        SenderName: v.senderId,
        TransactionType: "T",
        Message: message,
      },
    }),
    read: (reply) => byCode(reply?.statusCode, "200", reply?.responseResult ?? reply?.status, reply?.trxnId),
    balance: {
      request: (v) => ({ method: "POST", url: "https://api.mimsms.com/api/SmsSending/balanceCheck", data: { UserName: v.userName, Apikey: v.apiKey } }),
      read: (reply) => (String(reply?.statusCode) === "200" ? reply.responseResult : undefined),
    },
  },
  {
    id: "ssl",
    label: "SSL Wireless",
    hint: "The token and SID are in your ISMS Plus panel. SSL Wireless only accepts servers whose IP address it has allowed.",
    fields: [{ ...API_KEY, label: "API token" }, { ...SENDER, label: "SID", helper: "The sender ID SSL Wireless gave you." }],
    send: (v, phone, message) => ({
      method: "POST",
      url: "https://smsplus.sslwireless.com/api/v3/send-sms",
      data: { api_token: v.apiKey, sid: v.senderId, msisdn: with880(phone), sms: message, csms_id: randomBytes(10).toString("hex") },
    }),
    read: (reply) => {
      const sms = reply?.smsinfo?.[0];
      const verdict = byCode(reply?.status_code, "200", reply?.error_message, sms?.reference_id);
      // The request can succeed while its one number is refused.
      return verdict.outcome === "sent" && sms?.sms_status && sms.sms_status !== "SUCCESS"
        ? { outcome: "refused", code: String(sms.sms_status), text: sms.status_message }
        : verdict;
    },
  },
  {
    id: "greenweb",
    label: "GreenWeb (BDBulkSMS)",
    hint: "Make the token in your GreenWeb panel. The sender is set there too.",
    fields: [{ ...API_KEY, label: "Token" }],
    send: (v, phone, message) => ({
      method: "POST",
      url: "https://api.greenweb.com.bd/api.php?json",
      data: form({ token: v.apiKey, to: normaliseBdPhone(phone) || phone, message }),
    }),
    read: (reply) => {
      const sms = Array.isArray(reply) ? reply[0] : reply;
      return byCode(sms?.status, "SENT", sms?.statusmsg);
    },
  },
  {
    id: "smsbangladesh",
    label: "SMS Bangladesh",
    hint: "The user name and password you sign in to panel.smsbangladesh.com with.",
    fields: [
      { key: "userName", label: "User name", required: true },
      { key: "password", label: "Password", secret: true, required: true },
      { ...SENDER, label: "Sender ID or masking name" },
    ],
    // Its document says http, which now only redirects.
    send: (v, phone, message, isCode) => ({
      method: "GET",
      url: `https://panel.smsbangladesh.com/${isCode ? "otp" : "api"}`,
      params: { user: v.userName, password: v.password, from: v.senderId, to: with880(phone), text: message },
    }),
    read: (reply) => {
      const verdict = byCode(reply?.response_code, "100", reply?.message);
      // The request can succeed while its one number fails: bulk and codes say so differently.
      const number = reply?.delivery_status?.[0];
      const failed = String(reply?.success) === "0" || (number && String(number.Status) === "0") || /^failed$/i.test(String(reply?.status));
      return verdict.outcome === "sent" && failed ? { outcome: "refused", text: "The gateway could not deliver it to this number." } : verdict;
    },
    balance: {
      request: (v) => ({ method: "GET", url: "https://panel.smsbangladesh.com/balance", params: { user: v.userName, password: v.password } }),
      // The field is really named "AVAILABLE BALANCE =".
      read: (reply) => Object.entries(reply ?? {}).find(([name]) => /^available balance/i.test(name))?.[1],
    },
  },
  {
    id: "custom",
    label: "Other gateway (custom)",
    hint: "For any gateway with an HTTP API. Copy the details from its API document. Write {phone}, {message}, {key}, {secret} and {sender} where those belong.",
    fields: [
      { key: "url", label: "API address", required: true, url: true, placeholder: "https://sms.example.com/api/send" },
      {
        key: "method",
        label: "How it is sent",
        type: "select",
        required: true,
        initial: "get",
        options: [
          { value: "get", label: "GET, in the address" },
          { value: "form", label: "POST, as a form" },
          { value: "json", label: "POST, as JSON" },
        ],
      },
      { key: "apiKey", label: "API key", secret: true, helper: "Used where you write {key}." },
      { key: "apiSecret", label: "Secret or password", secret: true, helper: "Used where you write {secret}." },
      { key: "senderId", label: "Sender ID", helper: "Used where you write {sender}." },
      {
        key: "phoneFormat",
        label: "Phone number format",
        type: "select",
        required: true,
        initial: "880",
        options: [
          { value: "880", label: "8801XXXXXXXXX" },
          { value: "+880", label: "+8801XXXXXXXXX" },
          { value: "0", label: "01XXXXXXXXX" },
        ],
      },
      {
        key: "params",
        label: "Fields to send",
        type: "textarea",
        required: true,
        placeholder: "api_key={key}\nsenderid={sender}\nnumber={phone}\nmessage={message}",
        helper: "One name=value on each line. For JSON you may paste the whole body instead.",
      },
      { key: "headers", label: "Headers", type: "textarea", placeholder: "Authorization: Bearer {key}", helper: "Only if the gateway asks for them. One on each line." },
      {
        key: "successText",
        label: "Text in the reply when it worked",
        placeholder: "success",
        helper: "Without it, any normal reply counts as sent, also when the gateway refused the SMS.",
      },
    ],
    send: (v, phone, message) => {
      const local = normaliseBdPhone(phone);
      const number = !local ? phone : v.phoneFormat === "0" ? local : `${v.phoneFormat === "+880" ? "+" : ""}88${local}`;
      const values = { phone: number, message, key: v.apiKey ?? "", secret: v.apiSecret ?? "", sender: v.senderId ?? "" };
      const encoded = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, encodeURIComponent(value)]));
      const body = fill(readBody(v), values);
      const request = { url: fill(v.url, encoded), headers: fill(readLines(v.headers ?? "", ":"), values) };
      if (v.method === "json") return { ...request, method: "POST", data: body };
      return v.method === "form" ? { ...request, method: "POST", data: form(body) } : { ...request, method: "GET", params: body };
    },
    read: (reply, v) => {
      const text = typeof reply === "string" ? reply : JSON.stringify(reply ?? "");
      const sent = !v.successText || text.toLowerCase().includes(v.successText.toLowerCase());
      return { outcome: sent ? "sent" : "unclear", text };
    },
  },
];

export const smsProvider = (id: unknown) => SMS_PROVIDERS.find((provider) => provider.id === id);

const isPrivateIp = (host: string) => {
  const [a, b] = host.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
};

/** The server itself calls this address, so it may not lead into the server's own network. */
export const isPublicUrl = (text: string) => {
  try {
    const { protocol, hostname, username, password } = new URL(text);
    if (!/^https?:$/.test(protocol) || username || password || /[{}%]/.test(hostname)) return false;
    if (isIPv4(hostname)) return !isPrivateIp(hostname);
    return /^[a-z0-9.-]+\.[a-z][a-z0-9-]+\.?$/i.test(hostname) && !/\.(local|localhost|internal|lan|home|arpa)\.?$/i.test(hostname);
  } catch {
    return false;
  }
};

/** What is wrong with a custom gateway's request, if anything. */
export const customProblem = (values: SmsValues): string | undefined => {
  let body: Record<string, unknown>;
  try {
    body = readBody(values);
  } catch {
    return "The JSON body is not valid JSON.";
  }
  const whole = `${values.url} ${JSON.stringify(body)}`;
  if (!whole.includes("{phone}") || !whole.includes("{message}")) return "Write {phone} and {message} where the number and the text belong.";
  for (const [name, value] of Object.entries(readLines(values.headers ?? "", ":"))) {
    if (!value || !/^[\w-]+$/.test(name)) return "Write each header as Name: value.";
  }
  if (!values.apiKey && /\{key\}/.test(`${whole} ${values.headers}`)) return "Enter the API key, as {key} is used.";
  if (!values.apiSecret && /\{secret\}/.test(`${whole} ${values.headers}`)) return "Enter the secret, as {secret} is used.";
  return undefined;
};
