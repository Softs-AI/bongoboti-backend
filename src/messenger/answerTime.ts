interface Line {
  conversationId: unknown;
  from: string;
  sentAt: Date;
}

/** Seconds from each message the AI answered to its answer. `lines` are in order of time. */
export const answerSeconds = (lines: Line[]): number[] => {
  const waiting = new Map<string, number>();
  const seconds: number[] = [];
  for (const { conversationId, from, sentAt } of lines) {
    const id = String(conversationId);
    if (from === "customer") {
      if (!waiting.has(id)) waiting.set(id, Number(sentAt));
      continue;
    }
    const since = waiting.get(id);
    // Staff answered that one.
    waiting.delete(id);
    if (since !== undefined && from === "ai") seconds.push((Number(sentAt) - since) / 1000);
  }
  return seconds;
};

export const median = (values: number[]): number | null => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
