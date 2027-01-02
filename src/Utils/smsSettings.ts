import SmsSettings from "../AdminModels/SmsSettingsModel";
import { SMS_PANEL_API_KEY, SMS_PANEL_API_SECRET, SMS_PANEL_SENDER_ID } from "../Config";
import { decryptSecret, encryptSecret } from "../messenger/secrets";
import { customProblem, isPublicUrl, SMS_PROVIDERS, smsProvider, type SmsProvider, type SmsValues } from "./smsProviders";

const ONLY = { key: "sms" };
const FIRST = "reve";

/** One gateway's saved details: `secrets` are encrypted, `endings` are their last characters. */
export interface StoredSmsAccount {
  values: SmsValues;
  secrets: SmsValues;
  endings: SmsValues;
}

export interface SmsAccount {
  provider: SmsProvider;
  values: SmsValues;
}

/** Every gateway's saved details, so that changing back needs no typing. */
const readStored = async () => {
  const doc: any = await SmsSettings.findOne(ONLY).lean();
  const accounts: Record<string, StoredSmsAccount> = { ...(doc?.accounts ?? {}) };
  // Saved before there was a choice of gateways.
  if (!accounts[FIRST] && doc?.encryptedApiKey && doc.encryptedApiSecret && doc.senderId) {
    accounts[FIRST] = {
      values: { senderId: doc.senderId, ...(doc.balanceAccount ? { balanceAccount: doc.balanceAccount } : {}) },
      secrets: { apiKey: doc.encryptedApiKey, apiSecret: doc.encryptedApiSecret },
      endings: { apiKey: doc.keyEnding ?? "" },
    };
  }
  const chosen = doc?.provider ?? FIRST;
  return { accounts, chosen: accounts[chosen] && smsProvider(chosen) ? (chosen as string) : undefined };
};

const initialValues = (provider: SmsProvider): SmsValues =>
  Object.fromEntries(provider.fields.filter((field) => field.initial).map((field) => [field.key, field.initial!]));

const open = (provider: SmsProvider, account?: StoredSmsAccount): SmsValues => ({
  ...initialValues(provider),
  ...account?.values,
  ...Object.fromEntries(Object.entries(account?.secrets ?? {}).map(([key, value]) => [key, decryptSecret(value)])),
});

const hasEnvAccount = () => Boolean(SMS_PANEL_API_KEY && SMS_PANEL_API_SECRET && SMS_PANEL_SENDER_ID);

/** The gateway chosen on the Integration page, else the REVE account in the env. Null when there is neither. */
export const loadSmsAccount = async (): Promise<SmsAccount | null> => {
  const { accounts, chosen } = await readStored();
  if (chosen) {
    const provider = smsProvider(chosen)!;
    return { provider, values: open(provider, accounts[chosen]) };
  }
  if (!hasEnvAccount()) return null;
  const provider = smsProvider(FIRST)!;
  return {
    provider,
    values: { ...initialValues(provider), apiKey: SMS_PANEL_API_KEY, apiSecret: SMS_PANEL_API_SECRET, senderId: SMS_PANEL_SENDER_ID },
  };
};

/** What the Integration page may know. Never a key or a secret. */
export const smsSettings = async () => {
  const { accounts, chosen } = await readStored();
  return {
    source: chosen ? ("panel" as const) : hasEnvAccount() ? ("env" as const) : ("none" as const),
    provider: chosen ?? FIRST,
    providers: SMS_PROVIDERS.map(({ id, label, hint, fields }) => ({
      id,
      label,
      hint,
      fields,
      values: {
        ...initialValues(smsProvider(id)!),
        ...(id === FIRST && !chosen && hasEnvAccount() ? { senderId: SMS_PANEL_SENDER_ID } : {}),
        ...accounts[id]?.values,
      },
      /** The saved secrets, by their last characters. */
      savedSecrets: Object.fromEntries(Object.keys(accounts[id]?.secrets ?? {}).map((key) => [key, accounts[id].endings?.[key] ?? ""])),
    })),
  };
};

export interface SmsSettingsPatch {
  provider: SmsProvider;
  account: StoredSmsAccount;
  changed: string[];
}

/** The gateway and details in a request, or what is wrong with them. An empty secret keeps the saved one. */
export const readSmsPatch = (body: any, saved?: StoredSmsAccount): { patch: SmsSettingsPatch } | { problem: string } => {
  const provider = smsProvider(body?.provider);
  if (!provider) return { problem: "Choose an SMS gateway. If the list is missing, reload the page." };
  const account: StoredSmsAccount = { values: {}, secrets: { ...saved?.secrets }, endings: { ...saved?.endings } };
  const plain: SmsValues = {};
  const changed: string[] = [];
  for (const field of provider.fields) {
    const given = body?.values?.[field.key];
    const text = typeof given === "string" ? given.replace(/\r\n?/g, "\n").trim() : "";
    const name = field.label;
    if (text.length > (field.type === "textarea" ? 4000 : 300)) return { problem: `${name} is too long.` };
    if (field.type !== "textarea" && /[\x00-\x1f\x7f]/.test(text)) return { problem: `${name} does not look right.` };
    if (field.secret) {
      if (text) {
        if (!/^[\x20-\x7e]+$/.test(text)) return { problem: `${name} does not look right.` };
        account.secrets[field.key] = encryptSecret(text);
        account.endings[field.key] = text.length >= 8 ? text.slice(-4) : "";
        changed.push(name);
      }
      if (field.required && !account.secrets[field.key]) return { problem: `Enter: ${name}.` };
      plain[field.key] = text || (account.secrets[field.key] ? "saved" : "");
      continue;
    }
    if (field.required && !text) return { problem: `Enter: ${name}.` };
    if (field.options && !field.options.some((option) => option.value === text)) return { problem: `Choose: ${name}.` };
    if (field.url && !isPublicUrl(text)) return { problem: `${name} must be a public web address, such as https://sms.example.com/api.` };
    if (text !== (saved?.values[field.key] ?? "")) changed.push(name);
    if (text) account.values[field.key] = plain[field.key] = text;
  }
  const problem = provider.id === "custom" ? customProblem(plain) : undefined;
  return problem ? { problem } : { patch: { provider, account, changed } };
};

export const savedSmsAccount = async (provider: unknown) => (typeof provider === "string" ? (await readStored()).accounts[provider] : undefined);

/** Saves the details and makes this the gateway in use. */
export const saveSmsSettings = async ({ provider, account }: SmsSettingsPatch, updatedBy: unknown) => {
  await SmsSettings.updateOne(ONLY, { $set: { provider: provider.id, [`accounts.${provider.id}`]: account, updatedBy } }, { upsert: true });
};
