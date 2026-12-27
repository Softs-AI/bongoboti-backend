import axios from "axios";
import type { OpenAiLike } from "./agentLoop";
import { loadGeminiKey } from "./geminiKey";
import { GeminiPrice, priceOf, readyPrices, routedTo } from "./geminiPrices";
import { loadKeyQuota, noteAnswer, noteQuota, QuotaFacts, quotaFactsOf } from "./keyQuota";
import { recordUsage } from "./usage";

/**
 * Gemini speaks the OpenAI chat-completions dialect (tools included) at this
 * address. A plain HTTPS call is all the agent loop needs, so no SDK is added.
 */
const GEMINI_API = "https://generativelanguage.googleapis.com/v1beta";
const GEMINI_URL = `${GEMINI_API}/openai`;

const TIMEOUT_MS = 40_000;
/** Asked in this order when the wanted model is overloaded or at its usage limit. */
const BACKUP_MODELS = ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite"];
/** Every model is asked once, then the overloaded ones once more after a short wait. */
const ROUNDS = 2;
const ROUND_WAIT_MS = 2_000;
/** No new request starts after this long: the admin is waiting for the reply. */
const GIVE_UP_AFTER_MS = 60_000;
/** A model that could not answer is asked last for this long. */
const BUSY_FOR_MS = 120_000;
const CHECK_TIMEOUT_MS = 15_000;

/** Carries only what kind of failure it was: never the key or the request. */
export class GeminiError extends Error {
  status?: number;
  code?: string;

  /** Google's own word for it, such as UNAVAILABLE. */
  reason?: string;

  /** What a limit error says about the key. */
  quota?: QuotaFacts;

  constructor(status?: number, code?: string, reason?: string) {
    super("Gemini request failed");
    this.name = "GeminiError";
    this.status = status;
    this.code = code;
    this.reason = reason;
    Object.setPrototypeOf(this, GeminiError.prototype);
  }
}

const toGeminiError = (error: any) => {
  const body = error?.response?.data;
  const word = (Array.isArray(body) ? body[0] : body)?.error?.status;
  const failure = new GeminiError(
    error?.response?.status,
    error?.code,
    typeof word === "string" && /^[A-Z_]{1,40}$/.test(word) ? word : undefined,
  );
  if (failure.status === 429) failure.quota = quotaFactsOf(body);
  return failure;
};

const authHeaders = (apiKey: string) => ({
  Authorization: `Bearer ${apiKey}`,
  "Content-Type": "application/json",
});

/** Overload, or no answer at all: the same model may answer a moment later. */
const isTemporary = (status?: number) => status === undefined || status >= 500;

const busyUntil = new Map<string, number>();
const isBusy = (model: string) => (busyUntil.get(model) ?? 0) > Date.now();

/** The wanted model and its backups, the ones known to be overloaded last. */
const modelOrder = (wanted: string, backups: string[]) => {
  const models = [wanted, ...backups.filter((m) => m !== wanted)];
  return [...models.filter((m) => !isBusy(m)), ...models.filter(isBusy)];
};

interface ClientOptions {
  backups?: string[];
  timeoutMs?: number;
}

export const createGeminiClient = (
  apiKey: string,
  userId?: string,
  { backups = BACKUP_MODELS, timeoutMs = TIMEOUT_MS }: ClientOptions = {},
): OpenAiLike => ({
  chat: {
    completions: {
      async create(args: any) {
        const startedAt = Date.now();
        let failure: GeminiError | undefined;
        const outOfQuota = new Set<string>();
        let overloaded = false;
        for (let round = 1; round <= ROUNDS; round++) {
          if (round > 1 && !overloaded) break;
          if (round > 1) await new Promise((resolve) => setTimeout(resolve, ROUND_WAIT_MS));
          for (const model of modelOrder(args.model, backups)) {
            if (outOfQuota.has(model)) continue;
            if (failure && Date.now() - startedAt > GIVE_UP_AFTER_MS) throw failure;
            const callAt = Date.now();
            try {
              const { data } = await axios.post(
                `${GEMINI_URL}/chat/completions`,
                { ...args, model },
                { timeout: timeoutMs, headers: authHeaders(apiKey) },
              );
              busyUntil.delete(model);
              noteAnswer(apiKey, model);
              recordUsage({ kind: "chat", userId, model, startedAt: callAt, usage: data?.usage });
              return data;
            } catch (error: any) {
              const e = toGeminiError(error);
              recordUsage({ kind: "chat", userId, model, startedAt: callAt, failure: e });
              if (e.quota) noteQuota(apiKey, model, e.quota);
              // Limits are counted per model, so another one may still answer.
              if (e.status === 429) outOfQuota.add(model);
              if (isTemporary(e.status)) overloaded = true;
              const temporary = isTemporary(e.status) || e.status === 429;
              if (temporary) busyUntil.set(model, Date.now() + BUSY_FOR_MS);
              console.error(`assistant: ${model} failed status=${e.status ?? "none"} reason=${e.reason ?? "none"}`);
              // The wanted model's own answer says best what is wrong.
              if (model === args.model || !failure) failure = e;
              if (model === args.model && !temporary) throw e;
            }
          }
        }
        throw failure;
      },
    },
  },
});

/** Throws a GeminiError when Google refuses the key. No model has to be free for it. */
export const checkGeminiKey = async (apiKey: string) => {
  try {
    await axios.get(`${GEMINI_URL}/models`, {
      timeout: CHECK_TIMEOUT_MS,
      headers: authHeaders(apiKey),
    });
  } catch (error) {
    throw toGeminiError(error);
  }
};

export interface GeminiModel {
  id: string;
  name: string;
  /** The most tokens it reads and writes in one request. */
  inputLimit?: number;
  outputLimit?: number;
  price?: GeminiPrice;
  /** Google answers requests for it with this model. */
  routedTo?: string;
  /** Google told this key that its free limit for the model is zero. */
  noFreeQuota?: boolean;
}

/** Gemini models that make speech, pictures and so on cannot run the chat. */
const NOT_FOR_CHAT = /tts|image|audio|live|embedding|robotics|computer-use|transcribe|translate|nano-banana|omni|decision/;
export const MODEL_PATTERN = /^gemini-[a-z0-9.-]{1,80}$/;

/** The chat models this key can use, as Google lists them, newest version first. */
export const listGeminiModels = async (apiKey: string, syncPrices = false): Promise<GeminiModel[]> => {
  let listed: any[];
  const facts = Promise.all([loadKeyQuota(apiKey), readyPrices(syncPrices)]);
  // Awaited below; without this a failed model list would leave it unhandled.
  facts.catch(() => undefined);
  try {
    const { data } = await axios.get(`${GEMINI_API}/models`, {
      params: { pageSize: 1000 },
      timeout: CHECK_TIMEOUT_MS,
      headers: { "x-goog-api-key": apiKey },
    });
    listed = Array.isArray(data?.models) ? data.models : [];
  } catch (error) {
    throw toGeminiError(error);
  }
  const [{ noFreeQuota }] = await facts;
  const versioned = (id: string) => /^gemini-\d/.test(id);
  return listed
    .filter((m) => m?.supportedGenerationMethods?.includes?.("generateContent"))
    .map((m) => {
      const id = String(m.name ?? "").replace(/^models\//, "");
      return {
        id,
        name: String(m.displayName || id),
        inputLimit: Number(m.inputTokenLimit) || undefined,
        outputLimit: Number(m.outputTokenLimit) || undefined,
        price: priceOf(id),
        routedTo: routedTo(id),
        ...(noFreeQuota.has(id) ? { noFreeQuota: true } : {}),
      };
    })
    .filter(({ id }) => MODEL_PATTERN.test(id) && !NOT_FOR_CHAT.test(id))
    .sort(
      (a, b) =>
        Number(versioned(b.id)) - Number(versioned(a.id)) ||
        b.id.localeCompare(a.id, "en", { numeric: true }),
    );
};

/** The agent works through tools, so a model that cannot take one must fail the try. */
const TRY_TOOL = {
  type: "function",
  function: {
    name: "get_time",
    description: "Tells the time.",
    parameters: { type: "object", properties: {} },
  },
};

/** Asks the model for one tiny reply, once. Throws a GeminiError when it fails. */
export const tryGeminiModel = async (apiKey: string, model: string) => {
  const startedAt = Date.now();
  try {
    const { data } = await axios.post(
      `${GEMINI_URL}/chat/completions`,
      { model, messages: [{ role: "user", content: "Reply with OK." }], tools: [TRY_TOOL] },
      { timeout: CHECK_TIMEOUT_MS, headers: authHeaders(apiKey) },
    );
    recordUsage({ kind: "check", model, startedAt, usage: data?.usage });
    noteAnswer(apiKey, model);
  } catch (error) {
    const failure = toGeminiError(error);
    recordUsage({ kind: "check", model, startedAt, failure });
    if (failure.quota) noteQuota(apiKey, model, failure.quota);
    throw failure;
  }
};

/** The first backup model that answers, or null when none does. */
export const findBackupModel = async (apiKey: string, wanted: string): Promise<string | null> => {
  for (const model of BACKUP_MODELS.filter((m) => m !== wanted)) {
    try {
      await tryGeminiModel(apiKey, model);
      return model;
    } catch {
      // The next one may answer.
    }
  }
  return null;
};

/** The client for the shop's key, or null when none is set. */
export const getGeminiClient = async (userId?: string, options?: ClientOptions): Promise<OpenAiLike | null> => {
  const apiKey = await loadGeminiKey();
  return apiKey ? createGeminiClient(apiKey, userId, options) : null;
};

export interface FilePart {
  mimeType: string;
  data: Buffer;
}

/** Puts pictures or a recording into words. Throws a GeminiError when no model could. */
export const readFileWithGemini = async (
  files: FilePart | FilePart[],
  instruction: string,
  models: string[],
  timeoutMs: number,
): Promise<string> => {
  const apiKey = await loadGeminiKey();
  let failure = new GeminiError();
  if (!apiKey) throw failure;
  for (const model of models) {
    const startedAt = Date.now();
    try {
      const { data } = await axios.post(
        `${GEMINI_API}/models/${model}:generateContent`,
        {
          contents: [
            {
              role: "user",
              parts: [
                { text: instruction },
                ...[files].flat().map((file) => ({ inline_data: { mime_type: file.mimeType, data: file.data.toString("base64") } })),
              ],
            },
          ],
        },
        { timeout: timeoutMs, headers: { "x-goog-api-key": apiKey } },
      );
      const used = data?.usageMetadata;
      recordUsage({
        kind: "chat",
        model,
        startedAt,
        usage: { prompt_tokens: used?.promptTokenCount, total_tokens: used?.totalTokenCount },
      });
      const parts: any[] = data?.candidates?.[0]?.content?.parts ?? [];
      const text = parts.filter((p) => !p?.thought).map((p) => p?.text ?? "").join("").trim();
      if (text) return text;
    } catch (error) {
      failure = toGeminiError(error);
      recordUsage({ kind: "chat", model, startedAt, failure });
      console.error(`messenger: ${model} could not read a file status=${failure.status ?? "none"}`);
    }
  }
  throw failure;
};
