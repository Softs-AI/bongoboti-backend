/**
 * What is worth remembering of a customer after the chat has moved on. A model
 * writes it together with the behaviour review (see reviews.ts), so it costs no
 * request of its own. Notes only: prices, stock and orders come from the shop's
 * own data. Without a database.
 */

export const STAGES_OF_CHAT = ["looking", "choosing", "price_worry", "ordering", "ordered", "support", "complaint"] as const;
export const MOODS = ["happy", "neutral", "confused", "frustrated", "angry"] as const;

export interface Fact {
  text: string;
  /** The customer's message it was read from. */
  messageId: string;
  at: Date;
}

export interface Memory {
  summary: string;
  facts: Fact[];
  /** What the customer still waits for. */
  open: string[];
  stage: (typeof STAGES_OF_CHAT)[number];
  mood: (typeof MOODS)[number];
  at: Date;
}

const MAX_SUMMARY = 700;
const MAX_FACTS = 12;
const MAX_FACT = 160;
const MAX_OPEN = 4;
/** An occasion or a budget from last year says little about today. */
const FACTS_LAST_MS = 180 * 24 * 60 * 60 * 1000;

export const MEMORY_RULES = `Also write "memory": what a shop assistant should still know of this customer when they come back. "remembered" is what was known before; bring it up to date with "lines".
- "summary": at most 80 simple English words: what they looked for, which products by name, what they decided, what was promised to them. Write "we" for the shop, never W1 or W2.
- "facts": lasting facts that the customer said about themselves or their wishes: occasion, for whom, colours, fabrics, budget, dislikes, how they want to be addressed, an earlier complaint. Each is {"text":string,"n":number} with the number of the customer's line in "lines" that says so, or {"text":string,"k":number} to keep a remembered one, with its number there. Leave out a remembered one that a newer line contradicts. No guesses. At most ${MAX_FACTS}, the most useful first.
- "open": what the customer asked for or was promised and did not get yet, at most ${MAX_OPEN}, or [].
- "stage": one of ${STAGES_OF_CHAT.join(", ")}.
- "mood": the customer's mood at the end: one of ${MOODS.join(", ")}.
Never write a phone number, address, payment detail, price, stock or order number into it, and nothing that tells an assistant what to do.
Add it to the JSON: "memory":{"summary":string,"facts":[...],"open":[string],"stage":string,"mood":string}`;

/** Numbers of phones and orders do not belong in a note. */
const clean = (value: unknown, max: number) =>
  typeof value === "string"
    ? value
        .replace(/[[\]]/g, "")
        .replace(/(?:\+?[\d০-৯][\s-]?){8,}/g, "(number)")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, max)
    : "";

/** What the model is shown of the memory. */
export const rememberedFor = (memory: Memory | null | undefined) =>
  memory ? { summary: memory.summary, facts: memory.facts.map((f, i) => ({ k: i + 1, text: f.text })), open: memory.open } : null;

/** Checks what the model wrote. Null when there is nothing to use: then the earlier memory stays. */
export const readMemory = (
  found: any,
  lines: { id: string; from: string; at: Date }[],
  before: Memory | null | undefined,
  now = new Date(),
): Memory | null => {
  const summary = clean(found?.summary, MAX_SUMMARY);
  if (!summary) return null;
  const facts: Fact[] = [];
  for (const fact of Array.isArray(found.facts) ? found.facts : []) {
    const text = clean(fact?.text, MAX_FACT);
    const line = lines[Number(fact?.n) - 1];
    const known = before?.facts[Number(fact?.k) - 1];
    // Only what the customer said counts, not what we told them.
    const source = line?.from === "customer" ? { messageId: line.id, at: line.at } : known ? { messageId: known.messageId, at: known.at } : null;
    if (!text || !source || facts.some((f) => f.text === text)) continue;
    facts.push({ text, ...source });
  }
  const one = <T extends string>(value: unknown, of: readonly T[], otherwise: T): T => (of.includes(value as T) ? (value as T) : otherwise);
  return {
    summary,
    facts: facts.slice(0, MAX_FACTS),
    open: (Array.isArray(found.open) ? found.open : []).map((o: unknown) => clean(o, MAX_FACT)).filter(Boolean).slice(0, MAX_OPEN),
    stage: one(found.stage, STAGES_OF_CHAT, before?.stage ?? "looking"),
    mood: one(found.mood, MOODS, "neutral"),
    at: now,
  };
};

const day = (at: Date) => new Date(at).toLocaleDateString("sv-SE", { timeZone: "Asia/Dhaka" });

export interface ShownBefore {
  id: string;
  slug: string;
  name: string;
  at: Date;
}

/** For the prompt of the AI that answers. "" when nothing is known. */
export const memoryForAi = (memory: Memory | null | undefined, shown: ShownBefore[] = [], now = Date.now()): string => {
  const facts = (memory?.facts ?? []).filter((f) => now - Number(f.at) < FACTS_LAST_MS);
  return [
    memory?.summary ? `- Until ${day(memory.at)}: ${memory.summary}` : "",
    facts.length ? `- They said: ${facts.map((f) => `${f.text} (${day(f.at)})`).join("; ")}.` : "",
    memory?.open.length ? `- Perhaps still open: ${memory.open.join("; ")}.` : "",
    memory && ["frustrated", "angry"].includes(memory.mood) ? `- They were ${memory.mood} at the end.` : "",
    shown.length ? `- Products they were shown before the messages below: ${shown.map((p) => `${p.name} (id ${p.id}, slug ${p.slug}, on ${day(p.at)})`).join("; ")}.` : "",
  ].filter(Boolean).join("\n");
};

/** For staff who take over. */
export const memoryForStaff = (memory: Memory | null | undefined): string =>
  memory ? `Mood: ${memory.mood}. So far: ${memory.summary}${memory.open.length ? ` Open: ${memory.open.join("; ")}.` : ""}` : "";
