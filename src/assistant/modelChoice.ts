/**
 * Which Gemini models do which work, best first. Each model has its own usage
 * limit, so a long list also means that one limit does not stop the work.
 * The first that answers is used (see modelRace.ts).
 */

/** Advance AI, after the model chosen in its settings. It reads figures, so the cleverer quick one goes first. */
export const DALAL_BACKUPS = [
  "gemini-3-flash-preview",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.6-flash",
  "gemini-3.8-flash",
];

/** Messenger replies and voice messages: a customer waits, so the quickest go first. */
export const FAST_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3-flash-preview",
  "gemini-3.6-flash",
  "gemini-3.8-flash",
];

/** Looking at pictures. */
export const PHOTO_MODELS = [
  "gemini-3-flash-preview",
  "gemini-3.5-flash-lite",
  "gemini-3.6-flash",
  "gemini-3.1-flash-lite",
];

/** Telling two sarees apart needs the sharpest eye. A key without billing has no Pro, and then the others do it. */
export const COMPARE_MODELS = ["gemini-3.1-pro-preview", ...PHOTO_MODELS];
