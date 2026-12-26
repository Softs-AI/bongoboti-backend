/**
 * A customer waits for each answer, so the quick model is asked first. The
 * bigger ones took 15 to 40 seconds and were often overloaded.
 */
export const FAST_MODELS = ["gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-3.8-flash"];
export const REPLY_TIMEOUT_MS = 15_000;
