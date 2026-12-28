/** What an automation rule may be and when it may write to a customer. Decisions only, without a database. */
import { waitForHours } from "../calls/rules";

export const TRIGGERS = ["order_new", "order_status", "draft_left", "chat_quiet", "case_waiting", "back_in_stock", "low_stock"] as const;
export type Trigger = (typeof TRIGGERS)[number];
export const ACTIONS = ["notify", "messenger", "sms"] as const;
export type Action = (typeof ACTIONS)[number];
export const FIELDS = ["total", "district", "payment"] as const;
export const OPS = ["gte", "lte", "is", "not"] as const;

export interface Condition {
  field: (typeof FIELDS)[number];
  op: (typeof OPS)[number];
  value: string;
}

export interface Rule {
  name: string;
  trigger: Trigger;
  /** For "order_status". */
  status: string;
  /** For "low_stock": this many pieces or fewer. */
  threshold: number;
  conditions: Condition[];
  delayMinutes: number;
  action: Action;
  text: string;
  /** Also by email, for "notify". */
  byEmail: boolean;
  /** Messages in one day in Dhaka. */
  dailyLimit: number;
}

export type Facts = Partial<Record<"name" | "order" | "total" | "status" | "district" | "payment" | "product" | "link" | "reason", string>>;

/** What a rule found: one customer, order or product. */
export interface Subject {
  /** Unique within the rule, so nothing is ever done twice. */
  key: string;
  kind: "order" | "draft" | "conversation" | "product";
  id: string;
  label: string;
  /** From when the delay counts. */
  since: Date;
  phone?: string;
  userId?: string;
  conversationId?: string;
  facts: Facts;
}

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const MAX_DELAY = 30 * 24 * 60;
const MAX_SMS = 300;
const MAX_TEXT = 1000;
/** Shorter, and a customer who is still ordering would hear that they left. */
const MIN_LEFT = 30;
/** Meta takes messages for 24 hours after the customer last wrote. */
const MAX_QUIET = 22 * 60;

/** Which ways of telling somebody make sense. Nobody's phone is known from a quiet chat, and a product has no customer. */
const ACTIONS_OF: Record<Trigger, readonly Action[]> = {
  order_new: ACTIONS,
  order_status: ACTIONS,
  draft_left: ACTIONS,
  chat_quiet: ["notify", "messenger"],
  case_waiting: ["notify"],
  back_in_stock: ["notify", "sms"],
  low_stock: ["notify"],
};

const VARIABLES_OF: Record<Trigger, readonly (keyof Facts)[]> = {
  order_new: ["name", "order", "total", "status", "product"],
  order_status: ["name", "order", "total", "status", "product"],
  draft_left: ["name", "total", "product"],
  chat_quiet: ["name"],
  case_waiting: ["name", "reason"],
  back_in_stock: ["name", "product", "link"],
  low_stock: ["product", "total"],
};

const CONDITIONS_OF: Record<Trigger, readonly Condition["field"][]> = {
  order_new: FIELDS,
  order_status: FIELDS,
  draft_left: ["total"],
  chat_quiet: [],
  case_waiting: [],
  back_in_stock: [],
  low_stock: [],
};

const ABOUT_ORDERS: readonly Trigger[] = ["order_new", "order_status"];

/**
 * Not asked for by the customer, so opt-outs and the limits for each customer
 * count. What comes a day or more after an order is no news about it, but a
 * review request or the like.
 */
export const isMarketing = (rule: Pick<Rule, "trigger" | "action" | "delayMinutes">) =>
  rule.action !== "notify" && (!ABOUT_ORDERS.includes(rule.trigger) || rule.delayMinutes >= 24 * 60);

const words = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const whole = (value: unknown, from: number, to: number) => (Number.isInteger(value) && (value as number) >= from && (value as number) <= to ? (value as number) : null);

/** Checks what the panel sent. */
export const readRule = (input: any): { rule: Rule } | { problem: string } => {
  const trigger = TRIGGERS.find((t) => t === input?.trigger);
  const action = ACTIONS.find((a) => a === input?.action);
  const name = words(input?.name, 80);
  const text = words(input?.text, MAX_TEXT + 1);
  if (!name) return { problem: "Give the rule a name." };
  if (!trigger) return { problem: "Choose when the rule starts." };
  if (!action || !ACTIONS_OF[trigger].includes(action)) return { problem: "This action does not fit what starts the rule." };
  if (!text) return { problem: "Write the message." };
  const max = action === "sms" ? MAX_SMS : MAX_TEXT;
  if (text.length > max) return { problem: `The message can have at most ${max} characters.` };
  const unknown = [...text.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]).find((v) => !VARIABLES_OF[trigger].includes(v as keyof Facts));
  if (unknown !== undefined) return { problem: `{${unknown}} is not known for this rule. Use ${VARIABLES_OF[trigger].map((v) => `{${v}}`).join(", ")}.` };
  const status = words(input?.status, 60);
  if (trigger === "order_status" && !status) return { problem: "Choose the order status." };
  const threshold = trigger === "low_stock" ? whole(input?.threshold, 0, 10000) : 0;
  if (threshold === null) return { problem: "Give the number of pieces, from 0 to 10,000." };
  const delayMinutes = whole(input?.delayMinutes, 0, MAX_DELAY);
  if (delayMinutes === null) return { problem: "The delay can be at most 30 days." };
  if (trigger === "draft_left" && delayMinutes < MIN_LEFT) return { problem: `Wait at least ${MIN_LEFT} minutes, the customer may still be ordering.` };
  if (trigger === "chat_quiet" && (delayMinutes < MIN_LEFT || delayMinutes > MAX_QUIET)) {
    return { problem: "Wait between 30 minutes and 22 hours. Meta takes no message later than 24 hours after the customer wrote." };
  }
  const dailyLimit = whole(input?.dailyLimit, 1, 500);
  if (dailyLimit === null) return { problem: "The daily limit is from 1 to 500." };
  const conditions: Condition[] = [];
  for (const c of Array.isArray(input?.conditions) ? input.conditions.slice(0, 5) : []) {
    const field = CONDITIONS_OF[trigger].find((f) => f === c?.field);
    const op = OPS.find((o) => o === c?.op);
    const value = words(c?.value, 60);
    if (!field || !op || !value) return { problem: "Fill in every condition, or remove it." };
    const isNumber = field === "total";
    if (isNumber !== (op === "gte" || op === "lte")) return { problem: "A condition compares the wrong way." };
    if (isNumber && !(Number(value) >= 0)) return { problem: "Give the amount as a number." };
    conditions.push({ field, op, value });
  }
  return { rule: { name, trigger, action, text, status, threshold, delayMinutes, dailyLimit, conditions, byEmail: action === "notify" && input?.byEmail === true } };
};

export const fits = (conditions: Condition[], facts: Facts): boolean =>
  conditions.every(({ field, op, value }) => {
    const has = facts[field] ?? "";
    if (op === "gte") return Number(has) >= Number(value);
    if (op === "lte") return has !== "" && Number(has) <= Number(value);
    const same = has.trim().toLowerCase() === value.trim().toLowerCase();
    return op === "is" ? same : !same;
  });

/** Bengali names and missing ones read well too. */
export const render = (text: string, facts: Facts): string =>
  text
    .replace(/\{(\w+)\}/g, (_, key: keyof Facts) => (key === "total" && facts.total ? Number(facts.total).toLocaleString("en-US") : (facts[key] ?? "")))
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([,.!?।])/g, "$1")
    .trim();

/** Customers are written to between 9 AM and 9 PM. How long until then, 0 for now. */
export const waitForDay = (now: number) => waitForHours(now, 9, 21);

/** The start of the day in Dhaka, which has no daylight saving. */
export const dayStart = (now: number) => new Date(Math.floor((now + 6 * 60 * MINUTE) / DAY) * DAY - 6 * 60 * MINUTE);

const MAX_ATTEMPTS = 3;
/** When to try again after a failure that surely sent nothing. Null: give up. */
export const retryAt = (attempts: number, now: number): Date | null => (attempts >= MAX_ATTEMPTS ? null : new Date(now + (attempts === 1 ? 10 : 60) * MINUTE));

/** `skip` and `later` sent nothing. A plain error may have sent something, so there is no second try. */
export type Outcome = { did: "done" } | { did: "skip" | "retry" | "fail"; note: string } | { did: "later"; at: Date; note: string };

/** What a run becomes after an attempt. */
export const settle = (outcome: Outcome, attempts: number, now: number): { set: Record<string, unknown>; failed: boolean } => {
  const finishedAt = new Date(now);
  switch (outcome.did) {
    case "done":
      return { set: { status: "done", note: "", finishedAt }, failed: false };
    case "skip":
      return { set: { status: "skipped", note: outcome.note, finishedAt }, failed: false };
    case "later":
      // Waiting is not a failed attempt.
      return { set: { status: "waiting", note: outcome.note, dueAt: outcome.at, attempts: attempts - 1 }, failed: false };
    case "retry": {
      const at = retryAt(attempts, now);
      if (at) return { set: { status: "waiting", note: outcome.note, dueAt: at }, failed: false };
      return { set: { status: "failed", note: outcome.note, finishedAt }, failed: true };
    }
    case "fail":
      return { set: { status: "failed", note: outcome.note, finishedAt }, failed: true };
  }
};
