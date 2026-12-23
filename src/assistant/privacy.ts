/**
 * Keeps private shop data away from the AI provider.
 *
 * The model runs on someone else's server, so nothing private is sent there,
 * not even encrypted. Each private value (a customer's name, a phone number,
 * an amount, a count, an order number, ...) is replaced by a placeholder such
 * as `[[customer_1]]` before a request leaves this backend. The real value
 * stays here in the vault and is put back only
 *  - in the reply, on its way to the merchant's own screen, and
 *  - in a tool's arguments, on their way to this shop's own admin API.
 *
 * This module is pure: no database, no network.
 */

export const PRIVATE_KINDS = [
  "customer",
  "phone",
  "email",
  "address",
  "amount",
  "count",
  "percent",
  "order",
  "product",
  "code",
  "coupon",
  "shop",
  "date",
] as const;
export type PrivateKind = (typeof PRIVATE_KINDS)[number];

/** One hidden value. Stored with the chat message whose text uses it. */
export interface PrivateEntry {
  /** The placeholder without brackets: "customer_1". */
  t: string;
  v: string | number;
  /** The merchant typed it themselves, so a write tool may use it. */
  typed?: boolean;
}

/** A chat message as the model may see it again, with the values it hides. */
export interface PrivateCopy {
  text: string;
  vault: PrivateEntry[];
}

export type RevealedArgs =
  | { ok: true; args: string }
  | { ok: false; error: string };

const NUMERIC = new Set<PrivateKind>(["amount", "count", "percent"]);
/** Shop identifiers a write tool may take from a tool result. */
const WRITABLE = new Set<PrivateKind>(["order", "code", "coupon"]);

const TOKEN_SOURCE = `\\[{1,2}\\s*(${PRIVATE_KINDS.join("|")})_([0-9০-৯]+)\\s*\\]{1,2}`;
const tokenPattern = () => new RegExp(TOKEN_SOURCE, "gi");
export const hasPlaceholder = (text: string): boolean =>
  tokenPattern().test(text);

const BANGLA_DIGITS = "০১২৩৪৫৬৭৮৯";
/** Bangla digits as 0-9. One character stays one character. */
const latinDigits = (text: string) =>
  text.replace(/[০-৯]/g, (d) => String(BANGLA_DIGITS.indexOf(d)));
const banglaDigits = (text: string) =>
  text.replace(/[0-9]/g, (d) => BANGLA_DIGITS[Number(d)]);

/** Anything in double brackets, such as "[[bestDay]]". */
const BRACKETED = /\[\[\s*([^[\]\n]{1,60}?)\s*\]\]/g;

/** `text` without the sentences that contain a match of `broken`. */
const dropSentences = (text: string, broken: (sentence: string) => boolean) =>
  text
    .split("\n")
    .flatMap((line) => {
      if (!broken(line)) return [line];
      const kept = line
        .split(/(?<=[।!?]|\.(?=\s))/)
        .filter((sentence) => !broken(sentence))
        .join("")
        .trim();
      return kept ? [kept] : [];
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** A stored reply for the screen, without any code left in it. */
export const withoutCodes = (text: string): string =>
  dropSentences(text, (part) => part.search(BRACKETED) >= 0);

const BANGLA_MONTHS: Record<string, string> = {
  jan: "জানুয়ারি", feb: "ফেব্রুয়ারি", mar: "মার্চ", apr: "এপ্রিল", may: "মে", jun: "জুন",
  jul: "জুলাই", aug: "আগস্ট", sep: "সেপ্টেম্বর", oct: "অক্টোবর", nov: "নভেম্বর", dec: "ডিসেম্বর",
};
/** "07 Dec" as "7 Dec", or "৭ ডিসেম্বর". */
const shownDate = (value: string, bangla: boolean) => {
  const text = value.replace(/^0(?=\d)/, "");
  if (!bangla) return text;
  return banglaDigits(
    text.replace(/[A-Za-z]{3,}/g, (w) => BANGLA_MONTHS[w.slice(0, 3).toLowerCase()] ?? w),
  );
};

const fieldKey = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
// Bangladeshi mobile numbers in any spelling (+88, spaces, dashes, no leading
// zero), a started one ("01712"), and any other number written with a "+".
const PHONES = [
  /(?<![A-Za-z0-9])(?:(?:\+|00)?88[ -]?)?01(?:[ -]?\d){9}(?![A-Za-z0-9])/g,
  /(?<![A-Za-z0-9+-])1[3-9]\d{2}[ -]?\d{6}(?![A-Za-z0-9])/g,
  /(?<![A-Za-z0-9+/_.-])01\d{3,8}(?![A-Za-z0-9])/g,
  /(?<![A-Za-z0-9])\+\d(?:[ -]?\d){7,14}(?![A-Za-z0-9])/g,
];
const ORDER_NO = /(?<![\w/.-])[A-Za-z]{2,8}-\d{3,12}(?![\w-])/g;
const WORD = /[\p{L}\p{M}]+/gu;

// Endings that Bangla puts on a name: "রহিমের", "rahimer", "rahimke".
const SUFFIXES = [
  "দেরকে", "দের", "য়ের", "ের", "কে", "রা", "টা", "র",
  "derke", "der", "ke", "er", "ra", "ta", "r",
];
const MIN_NAME = 3;

/** The word itself and the word without a Bangla ending, lower case. */
export const nameForms = (word: string): string[] => {
  const lower = word.toLowerCase();
  const forms = [lower];
  for (const suffix of SUFFIXES) {
    if (lower.endsWith(suffix) && lower.length - suffix.length >= MIN_NAME) {
      forms.push(lower.slice(0, -suffix.length));
    }
  }
  return forms;
};

export const wordsOf = (text: string): string[] => text.match(WORD) ?? [];

const grouped = (value: number) =>
  value.toLocaleString("en-IN", { maximumFractionDigits: 2 });

const shown = (kind: PrivateKind, value: string | number, bangla: boolean) => {
  if (kind === "date") return shownDate(String(value), bangla);
  if (!NUMERIC.has(kind)) return String(value);
  const n = Number(value);
  const digits = grouped(Math.abs(n));
  const text =
    kind === "amount"
      ? `${n < 0 ? "-" : ""}৳${digits}`
      : kind === "percent"
        ? `${n < 0 ? "-" : ""}${digits}%`
        : `${n < 0 ? "-" : ""}${digits}`;
  return bangla ? banglaDigits(text) : text;
};

const kindOf = (token: string) => token.split("_")[0] as PrivateKind;

export const createPrivacyVault = (seed: PrivateEntry[] = []) => {
  const byToken = new Map<string, PrivateEntry>();
  const byValue = new Map<string, PrivateEntry>();
  const lastNumber = new Map<PrivateKind, number>();
  let names = new Set<string>();
  /** Field names of tool results and their value; null when it is not one value. */
  const fields = new Map<string, string | null>();

  const valueKey = (kind: PrivateKind, value: string | number) => {
    const text = String(value).trim().toLowerCase();
    // "+88 01712-345678" and "01712345678" are one number.
    if (kind === "phone") {
      const digits = latinDigits(text).replace(/\D/g, "");
      return `phone:${digits.length > 10 ? digits.slice(-10) : digits}`;
    }
    return `${kind}:${text.replace(/\s+/g, " ")}`;
  };

  const keep = (entry: PrivateEntry) => {
    const kind = kindOf(entry.t);
    byToken.set(entry.t, entry);
    // Two equal amounts are not the same fact, so numbers are never shared.
    if (!NUMERIC.has(kind)) byValue.set(valueKey(kind, entry.v), entry);
    const n = Number(entry.t.slice(kind.length + 1)) || 0;
    if (n > (lastNumber.get(kind) ?? 0)) lastNumber.set(kind, n);
  };
  for (const entry of seed) {
    if (entry && PRIVATE_KINDS.includes(kindOf(String(entry.t)))) keep({ ...entry });
  }

  const add = (kind: PrivateKind, value: string | number, typed = false) => {
    let entry = NUMERIC.has(kind) ? undefined : byValue.get(valueKey(kind, value));
    if (!entry) {
      entry = { t: `${kind}_${(lastNumber.get(kind) ?? 0) + 1}`, v: value };
      keep(entry);
    }
    if (typed) entry.typed = true;
    return `[[${entry.t}]]`;
  };

  const find = (kind: string, digits: string) =>
    byToken.get(`${kind.toLowerCase()}_${Number(latinDigits(digits))}`);

  /** `text` with every match of `pattern` hidden; placeholders are left alone. */
  const swap = (
    text: string,
    pattern: RegExp,
    kind: PrivateKind,
    typed: boolean,
  ): string => {
    // Matching runs on a copy with 0-9 digits; both have the same length.
    const copy = latinDigits(text);
    let out = "";
    let from = 0;
    for (const match of copy.matchAll(pattern)) {
      const at = match.index ?? 0;
      out += text.slice(from, at) + add(kind, text.slice(at, at + match[0].length), typed);
      from = at + match[0].length;
    }
    return out + text.slice(from);
  };

  const outsideTokens = (text: string, change: (part: string) => string) => {
    let out = "";
    let from = 0;
    for (const match of text.matchAll(tokenPattern())) {
      const at = match.index ?? 0;
      out += change(text.slice(from, at)) + match[0];
      from = at + match[0].length;
    }
    return out + change(text.slice(from));
  };

  /** Hides customers' names: neighbouring name words become one placeholder. */
  const swapNames = (text: string, typed: boolean): string => {
    if (names.size === 0) return text;
    const spans: { start: number; end: number }[] = [];
    for (const match of text.matchAll(WORD)) {
      const form = nameForms(match[0]).find((f) => names.has(f));
      if (!form) continue;
      const start = match.index ?? 0;
      const end = start + form.length;
      const last = spans[spans.length - 1];
      if (last && /^[ .]{1,2}$/.test(text.slice(last.end, start))) last.end = end;
      else spans.push({ start, end });
    }
    let out = "";
    let from = 0;
    for (const { start, end } of spans) {
      out += text.slice(from, start) + add("customer", text.slice(start, end), typed);
      from = end;
    }
    return out + text.slice(from);
  };

  const hideContacts = (text: string, typed: boolean) => {
    let out = outsideTokens(text, (part) => swap(part, EMAIL, "email", typed));
    for (const pattern of PHONES) {
      out = outsideTokens(out, (part) => swap(part, pattern, "phone", typed));
    }
    return outsideTokens(out, (part) => swap(part, ORDER_NO, "order", typed));
  };

  return {
    /** Words that belong to this shop's customers' names (see customerNames.ts). */
    knowNames(words: Iterable<string>) {
      names = new Set([...names, ...words]);
    },

    /** A placeholder for one value. Zero says nothing private, so it stays. */
    hide(kind: PrivateKind, value: unknown): string | number | undefined {
      if (value === undefined || value === null || value === "") return undefined;
      if (NUMERIC.has(kind)) {
        const n = Number(value);
        if (!Number.isFinite(n)) return undefined;
        return n === 0 ? 0 : add(kind, Math.round(n * 100) / 100);
      }
      const text = String(value).replace(/\s+/g, " ").trim().slice(0, 300);
      return text ? add(kind, text) : undefined;
    },

    /** The merchant's own text, safe to send. */
    protectText(text: string): string {
      return outsideTokens(hideContacts(text, true), (part) => swapNames(part, true));
    },

    /** Last check on what a tool returned: contacts and order numbers. */
    protectData(json: string): string {
      return hideContacts(json, false);
    },

    /**
     * Remembers a tool result's field names. The model sometimes writes a
     * field's name in brackets ("[[bestDay]]") instead of its placeholder.
     */
    learnFields(data: unknown) {
      const note = (name: unknown, value: unknown) => {
        const text = String(value);
        if (typeof value !== "number" && !hasPlaceholder(text)) return;
        const key = fieldKey(String(name));
        const seen = fields.get(key);
        fields.set(key, seen === undefined || seen === text ? text : null);
      };
      const walk = (node: unknown, inList = false): void => {
        if (Array.isArray(node)) return node.forEach((item) => walk(item, true));
        if (!node || typeof node !== "object") return;
        const row = node as Record<string, unknown>;
        // { name: "revenue", value: "[[amount_1]]" }
        if (typeof row.name === "string" && "value" in row) note(row.name, row.value);
        for (const [name, value] of Object.entries(row)) {
          if (value && typeof value === "object") walk(value);
          // A list has the same field in every row, so it names no one value.
          else if (!inList) note(name, value);
        }
      };
      walk(data);
    },

    /** The reply with field names in brackets replaced by their placeholder. */
    fixCodes(text: string): string {
      return text.replace(BRACKETED, (all, name: string) =>
        hasPlaceholder(all) ? all : (fields.get(fieldKey(name)) ?? all),
      );
    },

    /** Whether the text has a code that stands for nothing. */
    hasUnknownCode(text: string): boolean {
      for (const match of text.matchAll(tokenPattern())) {
        if (!find(match[1], match[2])) return true;
      }
      return text.replace(tokenPattern(), "").search(BRACKETED) >= 0;
    },

    /** The text without the sentences that have such a code. */
    dropUnknownCodes(text: string): string {
      return dropSentences(text, (part) => this.hasUnknownCode(part));
    },

    /** The model's reply with the real values, for the merchant's screen. */
    reveal(text: string): string {
      // Letters and digits; the ৳ sign alone does not make a text Bangla.
      const bangla = /[\u0985-\u09EF]/.test(text);
      return text
        // The amount brings its own sign: "৳ [[amount_1]]", "[[amount_1]] টাকা".
        .replace(/৳\s*(?=\[{1,2}\s*amount_)/gi, "")
        .replace(/(\[{1,2}\s*amount_[0-9০-৯]+\s*\]{1,2})\s*(?:টাকা|taka|tk\b\.?|BDT\b)/gi, "$1")
        .replace(/(\[{1,2}\s*percent_[0-9০-৯]+\s*\]{1,2})\s*(?:%|শতাংশ|percent\b)/gi, "$1")
        .replace(tokenPattern(), (_all, kind: string, digits: string) => {
          const entry = find(kind, digits);
          return entry ? shown(kindOf(entry.t), entry.v, bangla) : "…";
        });
    },

    /**
     * A tool call's arguments with the real values. A write tool publishes or
     * saves what it is given, so it only accepts what the merchant typed and
     * the shop's own order or coupon codes: text planted in shop data can then
     * never make the model copy a customer's details onto the storefront.
     */
    revealArgs(rawArgs: string, options: { write: boolean }): RevealedArgs {
      if (!hasPlaceholder(rawArgs)) return { ok: true, args: rawArgs };
      let error = "";
      const walk = (value: unknown): unknown => {
        if (Array.isArray(value)) return value.map(walk);
        if (value && typeof value === "object") {
          return Object.fromEntries(
            Object.entries(value).map(([key, nested]) => [key, walk(nested)]),
          );
        }
        if (typeof value !== "string") return value;
        return value.replace(tokenPattern(), (all, kind: string, digits: string) => {
          const entry = find(kind, digits);
          if (!entry) {
            error = `${all} is not a known placeholder. Use one exactly as a tool or the merchant gave it.`;
            return all;
          }
          const known = kindOf(entry.t);
          if (options.write && !entry.typed && !WRITABLE.has(known)) {
            error =
              "Private customer or business data cannot be saved through this tool. Only values the merchant typed can be used here.";
            return all;
          }
          if (known !== "phone") return String(entry.v);
          const phone = latinDigits(String(entry.v)).replace(/(?!^\+)\D/g, "");
          // Orders store "01…" and "+8801…"; searching the common part finds both.
          return options.write ? phone : phone.replace(/^(?:\+|00)?88(?=01)/, "");
        });
      };
      try {
        const args = JSON.stringify(walk(JSON.parse(rawArgs)));
        return error ? { ok: false, error } : { ok: true, args };
      } catch {
        return { ok: false, error: "Tool arguments are not valid JSON" };
      }
    },

    /** What to store so `text` can be replayed to the model later. */
    copyOf(text: string): PrivateCopy {
      const used = new Map<string, PrivateEntry>();
      for (const match of text.matchAll(tokenPattern())) {
        const entry = find(match[1], match[2]);
        if (entry) used.set(entry.t, { ...entry });
      }
      return { text, vault: [...used.values()] };
    },
  };
};

export type PrivacyVault = ReturnType<typeof createPrivacyVault>;

// ---------------------------------------------------------------------------
// Words the model gets instead of numbers and dates
// ---------------------------------------------------------------------------

/** The direction of a change, without its size: enough to explain a trend. */
export const trendWord = (changePercent: number, previous: number): string => {
  if (previous === 0) return changePercent === 0 ? "same" : "new, nothing before";
  const size = Math.abs(changePercent);
  if (size < 2) return "about the same";
  const direction = changePercent > 0 ? "up" : "down";
  return size < 10 ? `slightly ${direction}` : size < 50 ? direction : `sharply ${direction}`;
};

/** "3 days ago". */
export const ago = (value: unknown, now = Date.now()): string | undefined => {
  if (!value) return undefined;
  const at = new Date(value as any).getTime();
  if (Number.isNaN(at)) return undefined;
  const hours = Math.floor((now - at) / 3_600_000);
  if (hours < 0) return "in the future";
  if (hours < 1) return "just now";
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  if (days < 60) return `${days} day${days === 1 ? "" : "s"} ago`;
  return `${Math.floor(days / 30)} months ago`;
};
