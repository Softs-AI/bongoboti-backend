import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "crypto";
import AssistantSettings from "../AdminModels/AssistantSettingsModel";
import { GEMINI_API_KEY } from "../Config";
import { AUTO_MODEL } from "./autoModel";

/**
 * Where Dalal Chat's Gemini key comes from: the one saved on the Integration
 * page, else GEMINI_API_KEY in the env. The saved key is encrypted with a key
 * derived from JWT_SECRET_KEY, so the database alone does not give it away.
 */
const derive = (purpose: string) => {
  const secret = process.env.JWT_SECRET_KEY;
  if (!secret) throw new Error("JWT_SECRET_KEY is not set");
  return createHmac("sha256", secret).update(`dalal-chat:${purpose}`).digest();
};

const cipherKey = () => derive("gemini-key");
const serverId = () => createHash("sha256").update(derive("server-id")).digest("hex").slice(0, 16);

/** Tells keys apart without holding them. */
export const geminiKeyId = (apiKey: string) =>
  createHmac("sha256", derive("key-id")).update(apiKey).digest("hex").slice(0, 32);

const encrypt = (text: string) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", cipherKey(), iv);
  const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
};

const decrypt = (stored: string) => {
  const raw = Buffer.from(stored, "base64");
  const decipher = createDecipheriv("aes-256-gcm", cipherKey(), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
};

export const loadGeminiKey = async (): Promise<string> => {
  const saved = await AssistantSettings.findOne({ server: serverId() }).lean();
  return saved?.encryptedKey ? decrypt(saved.encryptedKey) : GEMINI_API_KEY;
};

export interface GeminiKeyStatus {
  source: "panel" | "env" | "none";
  keyEnding?: string;
  updatedAt?: Date;
}

/** What the settings dialog may know. Never the key itself. */
export const geminiKeyStatus = async (): Promise<GeminiKeyStatus> => {
  const saved = await AssistantSettings.findOne({ server: serverId() }).lean();
  if (saved?.encryptedKey) return { source: "panel", keyEnding: saved.keyEnding, updatedAt: saved.updatedAt };
  return GEMINI_API_KEY
    ? { source: "env", keyEnding: GEMINI_API_KEY.slice(-4) }
    : { source: "none" };
};

export const saveGeminiKey = async (apiKey: string, updatedBy: unknown) => {
  await AssistantSettings.updateOne(
    { server: serverId() },
    { $set: { encryptedKey: encrypt(apiKey), keyEnding: apiKey.slice(-4), updatedBy } },
    { upsert: true },
  );
};

export const removeGeminiKey = async () => {
  // The chosen model stays for the next key.
  await AssistantSettings.updateOne(
    { server: serverId() },
    { $unset: { encryptedKey: 1, keyEnding: 1 } },
  );
};

/** The model chosen on the Integration page, else AUTO_MODEL: each message gets the one that suits it. */
export const loadGeminiModel = async (): Promise<string> => {
  const saved = await AssistantSettings.findOne({ server: serverId() }).select("model").lean();
  return saved?.model || AUTO_MODEL;
};

/** null goes back to automatic. */
export const saveGeminiModel = async (model: string | null) => {
  await AssistantSettings.updateOne(
    { server: serverId() },
    model ? { $set: { model } } : { $unset: { model: 1 } },
    { upsert: Boolean(model), timestamps: false },
  );
};

export const loadMonthlyBudget = async (): Promise<number | null> => {
  const saved = await AssistantSettings.findOne({ server: serverId() }).select("monthlyBudgetUsd").lean();
  return saved?.monthlyBudgetUsd ?? null;
};

export const saveMonthlyBudget = async (usd: number | null) => {
  await AssistantSettings.updateOne(
    { server: serverId() },
    usd ? { $set: { monthlyBudgetUsd: usd } } : { $unset: { monthlyBudgetUsd: 1 } },
    { upsert: Boolean(usd), timestamps: false },
  );
};

/** Soft AI's saved key, and its model while Dalal Chat runs on it. */
export const loadSoftAi = async (): Promise<{ apiKey: string; model?: string } | null> => {
  const saved = await AssistantSettings.findOne({ server: serverId() }).lean();
  return saved?.softEncryptedKey ? { apiKey: decrypt(saved.softEncryptedKey), model: saved.softModel } : null;
};

/** What the Integration page may know. Never the key itself. */
export const softAiStatus = async () => {
  const saved = await AssistantSettings.findOne({ server: serverId() }).select("softKeyEnding softModel").lean();
  return { softKeyEnding: saved?.softKeyEnding, softModel: saved?.softModel };
};

/** Moves Dalal Chat to this Soft AI model; without a key the saved one stays. */
export const saveSoftAi = async (model: string, apiKey?: string) => {
  await AssistantSettings.updateOne(
    { server: serverId() },
    {
      $set: {
        softModel: model,
        ...(apiKey ? { softEncryptedKey: encrypt(apiKey), softKeyEnding: apiKey.slice(-4) } : {}),
      },
    },
    { upsert: true, timestamps: false },
  );
};

/** Back to Gemini. The key stays unless `forgetKey`. */
export const leaveSoftAi = async (forgetKey = false) => {
  await AssistantSettings.updateOne(
    { server: serverId() },
    { $unset: { softModel: 1, ...(forgetKey ? { softEncryptedKey: 1, softKeyEnding: 1 } : {}) } },
    { timestamps: false },
  );
};
