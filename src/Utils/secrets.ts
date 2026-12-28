import { timingSafeEqual } from "crypto";

/** Compares a webhook secret without leaking, by timing, how much of it matched. */
export const isSameSecret = (expected?: string, received?: unknown) => {
  if (!expected || typeof received !== "string") return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(received);
  return a.length === b.length && timingSafeEqual(a, b);
};
