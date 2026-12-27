import CallSettings from "../AdminModels/CallSettingsModel";
import { decryptSecret, encryptSecret } from "../messenger/secrets";

const ONLY = { key: "calls" };

const read = () => CallSettings.findOne(ONLY).lean();

/** What the settings dialog may know. Never the key. */
export const callSettings = async () => {
  const s = await read();
  return {
    connected: Boolean(s?.encryptedApiKey && s.encryptedWebhookSecret),
    enabled: Boolean(s?.enabled),
    keyEnding: s?.keyEnding ?? "",
    accountName: s?.accountName ?? "",
    shopName: s?.shopName ?? "বঙ্গবতী",
    deliveryNote: s?.deliveryNote ?? "",
    voice: s?.voice ?? ("FEMALE" as const),
    fromHour: s?.fromHour ?? 10,
    toHour: s?.toHour ?? 21,
    websiteEnabled: Boolean(s?.websiteEnabled),
    waitSeconds: s?.waitSeconds ?? 90,
    retries: s?.retries ?? 0,
    dailyLimit: s?.dailyLimit ?? 100,
  };
};
export type CallSettingsView = Awaited<ReturnType<typeof callSettings>>;

export const loadEngineKey = async (): Promise<string> => {
  const s = await read();
  return s?.encryptedApiKey ? decryptSecret(s.encryptedApiKey) : "";
};

export const loadWebhookSecret = async (): Promise<string> => {
  const s = await read();
  return s?.encryptedWebhookSecret ? decryptSecret(s.encryptedWebhookSecret) : "";
};

export const saveCallSettings = async (
  patch: Partial<Pick<CallSettingsView, "enabled" | "websiteEnabled" | "waitSeconds" | "retries" | "dailyLimit" | "accountName" | "shopName" | "deliveryNote" | "voice" | "fromHour" | "toHour">> & {
    apiKey?: string;
    webhookSecret?: string;
  },
  updatedBy: unknown,
) => {
  const { apiKey, webhookSecret, ...plain } = patch;
  await CallSettings.updateOne(
    ONLY,
    {
      $set: {
        ...plain,
        ...(apiKey ? { encryptedApiKey: encryptSecret(apiKey), keyEnding: apiKey.slice(-4) } : {}),
        ...(webhookSecret ? { encryptedWebhookSecret: encryptSecret(webhookSecret) } : {}),
        updatedBy,
      },
    },
    { upsert: true, setDefaultsOnInsert: true },
  );
};
