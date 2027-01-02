import axios from "axios";
import type { OpenAiLike } from "./agentLoop";
import type { ModelPlan } from "./autoModel";
import { geminiKeyId, loadGeminiKey } from "./geminiKey";
import { GeminiPrice, priceOf, readyPrices, routedTo } from "./geminiPrices";
import { limitRestMs, loadKeyQuota, noteAnswer, noteQuota, QuotaFacts, quotaFactsOf } from "./keyQuota";
import { DALAL_BACKUPS } from "./modelChoice";
import { firstAnswer } from "./modelRace";
import { recordUsage } from "./usage";

/**
 * Gemini speaks the OpenAI chat-completions dialect (tools included) at this
 * address. A plain HTTPS call is all the agent loop needs, so no SDK is added.
 */
const GEMINI_API = "https://generativelanguage.googleapis.com/v1beta";
const GEMINI_URL = `${GEMINI_API}/openai`;

/** A silent model gets a quicker one beside it after this long. */
const HEDGE_MS = 4_000;
const GIVE_UP_MS = 45_000;
/** Big pictures take any model longer. */
const FILE_HEDGE_MS = 9_000;
const CHECK_TIMEOUT_MS = 15_000;
/** A model that needs longer for one word is too slow to chat with. */
const TRY_TIMEOUT_MS = 8_000;

/** Carries only what kind of failure it was: never the key or the request. */
export class GeminiError extends Error {
  status?: number;
  code?: string;

  /** Google's own word for it, such as UNAVAILABLE. */
  reason?: string;

  /** What a limit error says about the key. */
  quota?: QuotaFacts;

  /** How long a used-up limit lasts. */
  restMs?: number;

  constructor(status?: number, code?: string, reason?: string) {
    super("Gemini request failed");
    this.name = "GeminiError";
    this.status = status;
    this.code = code;
    this.reason = reason;
    Object.setPrototypeOf(this, GeminiError.prototype);
  }
}

export const toGeminiError = (error: any) => {
  const body = error?.response?.data;
  const word = (Array.isArray(body) ? body[0] : body)?.error?.status;
  const failure = new GeminiError(
    error?.response?.status,
    error?.code,
    typeof word === "string" && /^[A-Z_]{1,40}$/.test(word) ? word : undefined,
  );
  if (failure.status === 429) {
    failure.quota = quotaFactsOf(body);
    failure.restMs = limitRestMs(body);
  }
  return failure;
};

const authHeaders = (apiKey: string) => ({
  Authorization: `Bearer ${apiKey}`,
  "Content-Type": "application/json",
});

const timedOut = () => new GeminiError(undefined, "ECONNABORTED");

interface ClientOptions {
  /** Asked in this order when the wanted model is slow, overloaded or at its usage limit. */
  backups?: string[];
  giveUpMs?: number;
  /** Automatic mode: picks the models for each request, in place of `args.model` and the backups. */
  plan?: (messages: any[]) => ModelPlan;
}

export const createGeminiClient = (
  apiKey: string,
  userId?: string,
  { backups = DALAL_BACKUPS, giveUpMs = GIVE_UP_MS, plan }: ClientOptions = {},
): OpenAiLike => ({
  chat: {
    completions: {
      create: (args: any) => {
        const planned = plan?.(args.messages);
        const efforts = new Map(planned?.steps.map(({ model, effort }) => [model, effort]));
        return firstAnswer(
          planned ? planned.steps.map(({ model }) => model) : [args.model, ...backups],
          async (model, signal) => {
            const startedAt = Date.now();
            try {
              const { data } = await axios.post(
                `${GEMINI_URL}/chat/completions`,
                { ...args, model, ...(efforts.get(model) ? { reasoning_effort: efforts.get(model) } : {}) },
                { timeout: giveUpMs, signal, headers: authHeaders(apiKey) },
              );
              noteAnswer(apiKey, model);
              recordUsage({ kind: "chat", userId, model, startedAt, usage: data?.usage });
              return data;
            } catch (error: any) {
              // Stopped because another model was quicker: for the usage page that is no answer in time.
              const e = signal.aborted ? timedOut() : toGeminiError(error);
              recordUsage({ kind: "chat", userId, model, startedAt, failure: e });
              if (e.quota) noteQuota(apiKey, model, e.quota);
              console.error(`assistant: ${model} failed status=${e.status ?? "none"} reason=${e.reason ?? e.code ?? "none"}`);
              throw e;
            }
          },
          { scope: geminiKeyId(apiKey), hedgeMs: planned?.hedgeMs ?? HEDGE_MS, giveUpMs, timedOut },
        );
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
      { timeout: TRY_TIMEOUT_MS, headers: authHeaders(apiKey) },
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
  for (const model of DALAL_BACKUPS.filter((m) => m !== wanted)) {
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
  giveUpMs: number,
): Promise<string> => {
  const apiKey = await loadGeminiKey();
  if (!apiKey) throw new GeminiError();
  const contents = [
    {
      role: "user",
      parts: [
        { text: instruction },
        ...[files].flat().map((file) => ({ inline_data: { mime_type: file.mimeType, data: file.data.toString("base64") } })),
      ],
    },
  ];
  return firstAnswer(
    models,
    async (model, signal) => {
      const startedAt = Date.now();
      let data: any;
      try {
        ({ data } = await axios.post(
          `${GEMINI_API}/models/${model}:generateContent`,
          { contents },
          { timeout: giveUpMs, signal, headers: { "x-goog-api-key": apiKey } },
        ));
      } catch (error) {
        const e = signal.aborted ? timedOut() : toGeminiError(error);
        recordUsage({ kind: "chat", model, startedAt, failure: e });
        if (e.quota) noteQuota(apiKey, model, e.quota);
        console.error(`messenger: ${model} could not read a file status=${e.status ?? "none"}`);
        throw e;
      }
      const used = data?.usageMetadata;
      recordUsage({
        kind: "chat",
        model,
        startedAt,
        usage: { prompt_tokens: used?.promptTokenCount, total_tokens: used?.totalTokenCount },
      });
      const parts: any[] = data?.candidates?.[0]?.content?.parts ?? [];
      const text = parts.filter((p) => !p?.thought).map((p) => p?.text ?? "").join("").trim();
      if (!text) {
        // Another model may find words. This one is not at fault, so it does not rest.
        const e = new GeminiError(undefined, "EMPTY");
        e.restMs = 0;
        throw e;
      }
      return text;
    },
    { scope: geminiKeyId(apiKey), hedgeMs: FILE_HEDGE_MS, giveUpMs, timedOut },
  );
};
