import { looksSecret } from "./memory";

/** How one admin wants Advance AI to talk to them. Their own choice, for them only. */
export const REPLY_LANGUAGES = ["auto", "bangla", "banglish", "english"] as const;
export const REPLY_LENGTHS = ["short", "balanced", "detailed"] as const;
export const REPLY_TONES = ["friendly", "formal", "direct"] as const;

export interface AssistantPreferences {
  nickname: string;
  language: (typeof REPLY_LANGUAGES)[number];
  length: (typeof REPLY_LENGTHS)[number];
  tone: (typeof REPLY_TONES)[number];
  instructions: string;
  /** Their own buttons on an empty chat, in place of the standard ones. */
  starters: string[];
  enterSends: boolean;
  /** Whether Advance AI learns from their chats and uses what it learned. */
  memory: boolean;
}

export const DEFAULT_PREFERENCES: AssistantPreferences = {
  nickname: "",
  language: "auto",
  length: "balanced",
  tone: "friendly",
  instructions: "",
  starters: [],
  enterSends: true,
  memory: true,
};

export const MAX_NICKNAME = 40;
export const MAX_INSTRUCTIONS = 600;
export const MAX_STARTERS = 6;
export const MAX_STARTER_CHARS = 120;

const line = (value: unknown, max: number) =>
  (typeof value === "string" ? value : "").replace(/[<>{}`]/g, "").replace(/\s+/g, " ").trim().slice(0, max);

const paragraph = (value: unknown, max: number) =>
  (typeof value === "string" ? value : "")
    .replace(/[<>{}`]/g, "")
    .replace(/[^\S\n]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);

const oneOf = <T extends string>(options: readonly T[], value: unknown, fallback: T): T =>
  options.includes(value as T) ? (value as T) : fallback;

/** Whatever was sent or stored, as complete and harmless preferences. */
export const cleanPreferences = (raw: any): AssistantPreferences => ({
  nickname: line(raw?.nickname, MAX_NICKNAME),
  language: oneOf(REPLY_LANGUAGES, raw?.language, "auto"),
  length: oneOf(REPLY_LENGTHS, raw?.length, "balanced"),
  tone: oneOf(REPLY_TONES, raw?.tone, "friendly"),
  instructions: paragraph(raw?.instructions, MAX_INSTRUCTIONS),
  starters: (Array.isArray(raw?.starters) ? raw.starters : [])
    .map((s: unknown) => line(s, MAX_STARTER_CHARS))
    .filter(Boolean)
    .slice(0, MAX_STARTERS),
  enterSends: raw?.enterSends !== false,
  memory: raw?.memory !== false,
});

/** These go to Gemini with every message, so nothing private may be in them. */
export const hasSecret = (p: AssistantPreferences) => looksSecret(p.nickname) || looksSecret(p.instructions);

const LANGUAGE_LINE: Record<string, string> = {
  bangla: "Always reply in Bangla in Bengali script, whatever language they write in.",
  banglish: "Always reply in Banglish: Bangla typed in English letters, with no Bengali script.",
  english: "Always reply in English, whatever language they write in.",
};
const LENGTH_LINE: Record<string, string> = {
  short: "Keep replies very short: one or two sentences unless they ask for more.",
  detailed: "Give fuller replies: explain the reasons and the numbers behind them.",
};
const TONE_LINE: Record<string, string> = {
  formal: "Use a formal, respectful tone.",
  direct: "Be direct and businesslike: no greetings, no small talk.",
};

/** The lines for the system prompt; empty when everything is at its default. */
export const buildPersonalBrief = (p: AssistantPreferences): string =>
  [
    p.nickname ? `Call them "${p.nickname}".` : "",
    LANGUAGE_LINE[p.language] ?? "",
    LENGTH_LINE[p.length] ?? "",
    TONE_LINE[p.tone] ?? "",
    p.instructions ? `In their own words: ${p.instructions}` : "",
  ]
    .filter(Boolean)
    .map((text) => `- ${text}`)
    .join("\n");
