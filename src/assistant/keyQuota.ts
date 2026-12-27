import AssistantKeyQuota from "../AdminModels/AssistantKeyQuotaModel";
import { geminiKeyId } from "./geminiKey";

/** Google can give a model free quota later, so an old answer no longer counts. */
const BELIEVE_FOR_MS = 7 * 24 * 60 * 60 * 1000;

export interface QuotaFacts {
  tier?: "free" | "paid";
  /** The free limit of the asked model is zero for this key. */
  noFreeQuota: boolean;
}

/** Reads only the tier and a zero limit out of a limit error, for example "…free_tier_requests, limit: 0". */
export const quotaFactsOf = (body: any): QuotaFacts | undefined => {
  const error = (Array.isArray(body) ? body[0] : body)?.error;
  const text = `${error?.message ?? ""}\n${JSON.stringify(error?.details ?? "")}`;
  const free = /free_?tier/i.test(text);
  if (!free && !/paid_?tier/i.test(text)) return undefined;
  return { tier: free ? "free" : "paid", noFreeQuota: /free_tier[^\n]*?limit:\s*0(?![\d.])/i.test(text) };
};

const HOUR_MS = 60 * 60 * 1000;

/** How long to leave a model alone after a limit error: a zero limit stays, a day's limit lasts, a minute's one is told in seconds. */
export const limitRestMs = (body: any): number | undefined => {
  if (quotaFactsOf(body)?.noFreeQuota) return 6 * HOUR_MS;
  const error = (Array.isArray(body) ? body[0] : body)?.error;
  const text = `${error?.message ?? ""}\n${JSON.stringify(error?.details ?? "")}`;
  if (/per_?day/i.test(text)) return HOUR_MS;
  const seconds = Number(/"retryDelay":"([\d.]+)s"/.exec(text)?.[1]);
  return seconds > 0 ? Math.min(seconds * 1000 + 1000, HOUR_MS) : undefined;
};

const quietly = (work: Promise<unknown>) =>
  void work.catch((error: any) => console.error(`assistant: key quota not noted (${error?.name ?? "Error"})`));

export const noteQuota = (apiKey: string, model: string, facts: QuotaFacts) => {
  const keyId = geminiKeyId(apiKey);
  quietly(
    (async () => {
      await AssistantKeyQuota.updateOne({ keyId }, { $set: { tier: facts.tier }, $pull: { noFreeQuota: { model } } }, { upsert: true });
      if (facts.noFreeQuota) await AssistantKeyQuota.updateOne({ keyId }, { $push: { noFreeQuota: { model, at: new Date() } } });
    })(),
  );
};

/** The model answered, so the key does have quota for it. */
export const noteAnswer = (apiKey: string, model: string) =>
  quietly(
    AssistantKeyQuota.updateOne(
      { keyId: geminiKeyId(apiKey), "noFreeQuota.model": model },
      { $pull: { noFreeQuota: { model } } },
    ).exec(),
  );

export const loadKeyQuota = async (apiKey: string) => {
  const saved = await AssistantKeyQuota.findOne({ keyId: geminiKeyId(apiKey) }).lean();
  const recent = (saved?.noFreeQuota ?? []).filter(({ at }) => Date.now() - new Date(at).getTime() < BELIEVE_FOR_MS);
  return { tier: saved?.tier ?? null, noFreeQuota: new Set(recent.map(({ model }) => model)) };
};
