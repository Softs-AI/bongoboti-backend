/**
 * Sliding-window rate limiter kept in process memory.
 *
 * It is PER PROCESS: with several backend instances (or after a restart) each
 * has its own counts, so the real ceiling is `limit` times the instance count.
 * That is acceptable for v1; move the counts to Redis if a hard cap is needed.
 */
export const createRateLimiter = (opts: { limit: number; windowMs: number }) => {
  const hits = new Map<string, number[]>();

  const prune = (now: number) => {
    for (const [key, times] of hits) {
      if (times.length === 0 || now - times[times.length - 1] >= opts.windowMs) {
        hits.delete(key);
      }
    }
  };

  return {
    /** Records a hit and returns true, or returns false when `key` is over the limit. */
    tryConsume(key: string): boolean {
      const now = Date.now();
      // Bound memory: sweep idle keys once the map grows.
      if (hits.size > 1000) prune(now);
      const recent = (hits.get(key) ?? []).filter((t) => now - t < opts.windowMs);
      if (recent.length >= opts.limit) {
        hits.set(key, recent);
        return false;
      }
      recent.push(now);
      hits.set(key, recent);
      return true;
    },
    reset() {
      hits.clear();
    },
  };
};

/** 20 chat messages per minute per user. */
export const assistantChatLimiter = createRateLimiter({
  limit: 20,
  windowMs: 60_000,
});
