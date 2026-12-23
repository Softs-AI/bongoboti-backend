import AssistantUsage from "../AdminModels/AssistantUsageModel";
import { costOf, readyPrices } from "./geminiPrices";

const count = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
};

/** The token counts of a chat-completions reply. */
export const tokensOf = (usage: any) => {
  const inputTokens = count(usage?.prompt_tokens);
  return {
    inputTokens,
    cachedTokens: Math.min(inputTokens, count(usage?.prompt_tokens_details?.cached_tokens)),
    // Thinking can be missing from completion_tokens, but never from the total.
    outputTokens: Math.max(count(usage?.completion_tokens), count(usage?.total_tokens) - inputTokens),
  };
};

/** Never waits and never throws: counting must not hold up or break a reply. */
export const recordUsage = (entry: {
  kind: "chat" | "check";
  userId?: string;
  model: string;
  startedAt: number;
  /** The reply's `usage`; left out when the request failed. */
  usage?: unknown;
  failure?: { status?: number; reason?: string; code?: string };
}) => {
  const { kind, userId, model, startedAt, usage, failure } = entry;
  const tokens = tokensOf(usage);
  const durationMs = Date.now() - startedAt;
  void (async () => {
    if (!failure) await readyPrices();
    await AssistantUsage.create({
      kind,
      ...(userId ? { userId } : {}),
      modelId: model,
      ok: !failure,
      ...(failure ? { status: failure.status, reason: failure.reason ?? failure.code } : {}),
      ...tokens,
      ...(failure ? { costUsd: 0 } : { costUsd: costOf(model, tokens) }),
      durationMs,
    });
  })().catch((error: any) => console.error(`assistant: usage not recorded (${error?.name ?? "Error"})`));
};
