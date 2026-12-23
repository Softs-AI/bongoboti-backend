import type { MemoryLanguage } from "../AdminModels/AssistantUserMemoryModel";
import { MAX_NOTE_CHARS } from "./tools/display";

/**
 * Pure helpers for the assistant's per-merchant memory: guessing which
 * language a message is in, naming what a tool call was about, cleaning a
 * note before it is stored, and writing the short brief the model sees.
 */

const BENGALI_SCRIPT = /[\u0980-\u09FF]/;

// Common Bangla words typed in English letters, none of them an English word
// or a common name where that can be avoided. Two hits, or one in a short
// message, is enough to call it Banglish. customerNames.ts also takes these as
// "not a name", so never add a word that people are called.
export const BANGLISH_WORDS = new Set(
  [
    "ami", "amar", "amake", "apni", "apnar", "tumi", "tomar", "ki", "keno", "kivabe", "kibhabe",
    "koro", "koren", "korbo", "korte", "kore", "korsi", "korechi", "dao", "dau", "den", "dite", "dekhao",
    "dekhan", "dekhi", "ache", "ase", "achhe", "nai", "nei", "na", "hobe", "hoy", "hoise", "hoyeche",
    "gulo", "guli", "ta", "ti", "er", "theke", "ekhon", "akhon", "valo", "bhalo", "chai", "lagbe",
    "kotha", "bolo", "bolen", "sob", "shob", "dokan", "koyta", "koto", "kemon", "jodi", "tahole",
    "abar", "arekta", "ekta", "kichu", "kisu", "jinish", "pathao", "bechi", "becha", "taka",
    "daw", "dew", "deo", "kon", "kontar", "etar", "oita", "aro", "gula", "aj", "ajke",
    "ajker", "kal", "kalke", "gotokal", "prothom", "sesh", "shesh", "beshi", "besi", "bikri", "bujhai", "bujao", "ke",
    "kar", "sathe", "mash", "diner", "masher", "barabo", "korchi", "korse", "korche",
    "ei", "oi", "ar", "maser", "mase", "konta", "konti", "kobe", "kothay", "kothai", "koita", "kora", "korle",
    "hocche", "hochche", "hosse", "chilo", "silo", "geche", "gese", "jabe", "eseche", "esheche", "onek", "khub",
    "shudhu", "sudhu", "soptaho", "soptahe", "bochor", "amader", "jonno", "jonne", "eita", "oigulo", "eigulo",
  ].map((w) => w.toLowerCase()),
);

export const detectLanguage = (text: string): MemoryLanguage => {
  const value = String(text ?? "");
  if (BENGALI_SCRIPT.test(value)) return "bangla";
  const words = value.toLowerCase().match(/[a-z]+/g) ?? [];
  if (words.length === 0) return "english";
  const hits = words.filter((w) => BANGLISH_WORDS.has(w)).length;
  if (hits >= 2 || (hits === 1 && words.length <= 6)) return "banglish";
  return "english";
};

/** What a tool call was about, as a short topic name. */
export const topicForTool = (tool: string): string | null => {
  if (/product|show_products/.test(tool)) return "products";
  if (/customer/.test(tool)) return "customers";
  if (tool === "best_sellers") return "products";
  if (/order/.test(tool)) return "orders";
  if (/coupon/.test(tool)) return "coupons";
  if (/banner/.test(tool)) return "banners";
  if (/categor/.test(tool)) return "categories";
  if (/brand/.test(tool)) return "brands";
  if (/dashboard|sales/.test(tool)) return "sales";
  if (/setting|contact/.test(tool)) return "shop settings";
  if (/review/.test(tool)) return "reviews";
  return null;
};

const SECRETISH =
  /(password|passcode|otp|pin\b|api[ _-]?key|token|secret|\b\d{6,}\b|[a-f0-9]{24}|https?:\/\/|@[a-z0-9-]+\.)/i;

/** Something that looks like a password, id, phone number, link or email. */
export const looksSecret = (text: string) => SECRETISH.test(text);

/**
 * A note fit to keep: one line, no markup, nothing that looks like a secret,
 * an id, a phone number, a link or an email. Returns "" to drop it.
 */
export const cleanNote = (raw: unknown): string => {
  const text = String(raw ?? "")
    .replace(/[<>{}`]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NOTE_CHARS);
  if (text.length < 3 || SECRETISH.test(text)) return "";
  return text;
};

const LANGUAGE_LABEL: Record<MemoryLanguage, string> = {
  bangla: "Bangla in Bengali script",
  banglish: "Bangla typed in English letters (Banglish)",
  english: "English",
};

/**
 * The few lines about this merchant that go into the system prompt. Only
 * counts, fixed labels and the merchant's own cleaned notes.
 */
export const buildMemoryBrief = (memory: {
  languages?: Partial<Record<MemoryLanguage, number>>;
  topics?: Map<string, number> | Record<string, number>;
  notes?: { text: string }[];
  lastLanguage?: MemoryLanguage;
} | null | undefined): string => {
  if (!memory) return "";
  const lines: string[] = [];

  const langs = memory.languages ?? {};
  const total = (langs.bangla ?? 0) + (langs.banglish ?? 0) + (langs.english ?? 0);
  if (total >= 2) {
    const top = (Object.entries(langs) as [MemoryLanguage, number][]).sort((a, b) => b[1] - a[1])[0];
    if (top && top[1] > 0) {
      lines.push(`- Usually writes in ${LANGUAGE_LABEL[top[0]]} (${top[1]} of ${total} messages).`);
    }
  }

  const topicEntries =
    memory.topics instanceof Map
      ? [...memory.topics.entries()]
      : Object.entries(memory.topics ?? {});
  const topTopics = topicEntries
    .filter(([, n]) => typeof n === "number" && n > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([name]) => name.replace(/[^a-z -]/gi, "").slice(0, 30))
    .filter(Boolean);
  if (topTopics.length) lines.push(`- Most often works on: ${topTopics.join(", ")}.`);

  const notes = (memory.notes ?? [])
    .map((n) => cleanNote(n?.text))
    .filter(Boolean)
    .slice(-10);
  for (const note of notes) lines.push(`- Note: ${note}`);

  return lines.join("\n");
};
