import axios from "axios";
import { SOFT_AI_BASE_URL } from "../Config";
import type { OpenAiLike } from "./agentLoop";
import { toGeminiError } from "./geminiClient";
import { recordUsage } from "./usage";

/** Our own models load on first use and read long prompts slowly. */
const ANSWER_TIMEOUT_MS = 120_000;
const LIST_TIMEOUT_MS = 10_000;

const headers = (apiKey: string) => ({ Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" });

/** Dalal Chat on our own hosted models. One try: a second copy of a slow request only slows the one machine more. */
export const createSoftAiClient = (apiKey: string, userId?: string): OpenAiLike => ({
  chat: {
    completions: {
      create: async (args: any) => {
        const startedAt = Date.now();
        try {
          const { data } = await axios.post(
            `${SOFT_AI_BASE_URL}/chat/completions`,
            // These models think out loud by default, which only adds waiting here.
            { reasoning_effort: "none", ...args },
            { timeout: ANSWER_TIMEOUT_MS, headers: headers(apiKey) },
          );
          recordUsage({ kind: "chat", userId, model: args.model, startedAt, usage: data?.usage });
          return data;
        } catch (error) {
          const failure = toGeminiError(error);
          recordUsage({ kind: "chat", userId, model: args.model, startedAt, failure });
          throw failure;
        }
      },
    },
  },
});

/** The chat models this key may use right now. Throws when the key is refused or nothing answers. */
export const listSoftModels = async (apiKey: string): Promise<string[]> => {
  try {
    const { data } = await axios.get(`${SOFT_AI_BASE_URL}/models`, { timeout: LIST_TIMEOUT_MS, headers: headers(apiKey) });
    return (data?.data ?? []).filter((m: any) => m?.kind === "chat").map((m: any) => String(m.id));
  } catch (error) {
    throw toGeminiError(error);
  }
};
