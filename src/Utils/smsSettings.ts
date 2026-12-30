import SmsSettings from "../AdminModels/SmsSettingsModel";
import { SMS_PANEL_API_KEY, SMS_PANEL_API_SECRET, SMS_PANEL_SENDER_ID } from "../Config";
import { decryptSecret, encryptSecret } from "../messenger/secrets";

const ONLY = { key: "sms" };
const DEFAULT_BALANCE_ACCOUNT = "softs.ai";

const read = () => SmsSettings.findOne(ONLY).lean();

export interface SmsAccount {
  apiKey: string;
  apiSecret: string;
  senderId: string;
}

/** The account saved on the Integration page, else the one in the env. Null when neither is complete. */
export const loadSmsAccount = async (): Promise<SmsAccount | null> => {
  const s = await read();
  if (s?.encryptedApiKey && s.encryptedApiSecret && s.senderId) {
    return { apiKey: decryptSecret(s.encryptedApiKey), apiSecret: decryptSecret(s.encryptedApiSecret), senderId: s.senderId };
  }
  return SMS_PANEL_API_KEY && SMS_PANEL_API_SECRET && SMS_PANEL_SENDER_ID
    ? { apiKey: SMS_PANEL_API_KEY, apiSecret: SMS_PANEL_API_SECRET, senderId: SMS_PANEL_SENDER_ID }
    : null;
};

/** What the Integration page may know. Never the key or the secret. */
export const smsSettings = async () => {
  const s = await read();
  const balanceAccount = s?.balanceAccount || DEFAULT_BALANCE_ACCOUNT;
  if (s?.encryptedApiKey && s.encryptedApiSecret && s.senderId) {
    return { source: "panel" as const, keyEnding: s.keyEnding ?? "", senderId: s.senderId, balanceAccount };
  }
  return SMS_PANEL_API_KEY && SMS_PANEL_API_SECRET && SMS_PANEL_SENDER_ID
    ? { source: "env" as const, keyEnding: SMS_PANEL_API_KEY.slice(-4), senderId: SMS_PANEL_SENDER_ID, balanceAccount }
    : { source: "none" as const, keyEnding: "", senderId: "", balanceAccount };
};

export interface SmsSettingsPatch {
  apiKey?: string;
  apiSecret?: string;
  senderId?: string;
  balanceAccount?: string;
}

/** The changes in a request, or what is wrong with it. An empty key or secret keeps the saved one. */
export const readSmsPatch = (body: any, saved: boolean): { patch: SmsSettingsPatch } | { problem: string } => {
  const text = (name: string) => (typeof body?.[name] === "string" ? body[name].trim() : "");
  const [apiKey, apiSecret, senderId, balanceAccount] = ["apiKey", "apiSecret", "senderId", "balanceAccount"].map(text);
  if (!senderId) return { problem: "Enter the sender ID." };
  if (senderId.length > 40) return { problem: "The sender ID is too long." };
  if (!saved && (!apiKey || !apiSecret)) return { problem: "Enter both the API key and the API secret." };
  if (Boolean(apiKey) !== Boolean(apiSecret)) return { problem: "Enter the new API key and secret together." };
  for (const secret of [apiKey, apiSecret]) {
    if (secret && !/^[\x21-\x7e]{4,300}$/.test(secret)) return { problem: "The API key or secret does not look right." };
  }
  if (balanceAccount && !/^[\w.@-]{1,80}$/.test(balanceAccount)) return { problem: "The balance account name does not look right." };
  return {
    patch: {
      senderId,
      ...(apiKey ? { apiKey, apiSecret } : {}),
      ...(balanceAccount ? { balanceAccount } : {}),
    },
  };
};

export const saveSmsSettings = async ({ apiKey, apiSecret, ...plain }: SmsSettingsPatch, updatedBy: unknown) => {
  await SmsSettings.updateOne(
    ONLY,
    {
      $set: {
        ...plain,
        ...(apiKey ? { encryptedApiKey: encryptSecret(apiKey), keyEnding: apiKey.slice(-4) } : {}),
        ...(apiSecret ? { encryptedApiSecret: encryptSecret(apiSecret) } : {}),
        updatedBy,
      },
    },
    { upsert: true },
  );
};
