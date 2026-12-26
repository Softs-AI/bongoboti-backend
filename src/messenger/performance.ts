/** Who answers customers, how fast, and with what result. Without a database. */
import { isMissed } from "../calls/rules";
import { median } from "./answerTime";

const DAY = 24 * 60 * 60 * 1000;
/** Bangladesh has no daylight saving. */
const DHAKA = 6 * 60 * 60 * 1000;
const QUICK_SECONDS = 5 * 60;

export type AgentKind = "ai" | "staff" | "page";

export interface ReportLine {
  conversationId: unknown;
  from: string;
  adminName?: string;
  sentAt: Date;
}

export interface TeamCall {
  conversationId: string;
  at: Date;
}

export interface ReportOrder {
  conversationId: string;
  at: Date;
  amount: number;
  /** The customer confirmed to the AI, and no staff was needed. */
  byAi: boolean;
  cancelled: boolean;
}

interface Tally {
  kind: AgentKind;
  name: string;
  messages: number;
  served: Set<string>;
  seconds: number[];
  bought: Set<string>;
  orders: number;
  cancelled: number;
  amount: number;
}

const agentOf = (line: ReportLine): { key: string; kind: AgentKind; name: string } => {
  if (line.from === "ai") return { key: "ai", kind: "ai", name: "AI" };
  if (line.from === "page") return { key: "page", kind: "page", name: "Facebook inbox" };
  const name = line.adminName?.trim() || "Staff";
  return { key: `staff:${name}`, kind: "staff", name };
};

export const dhakaDay = (at: Date | number) => new Date(Number(at) + DHAKA).toISOString().slice(0, 10);

/**
 * `lines`, `teamCalls` and `orders` may start before `from`: what is older only
 * tells who was waiting and who wrote last, and is not counted.
 */
export const performance = (
  { lines, teamCalls, orders }: { lines: ReportLine[]; teamCalls: TeamCall[]; orders: ReportOrder[] },
  from: Date,
  to: Date,
) => {
  const agents = new Map<string, Tally>();
  const tallyOf = ({ key, kind, name }: ReturnType<typeof agentOf>) => {
    let tally = agents.get(key);
    if (!tally) {
      tally = { kind, name, messages: 0, served: new Set(), seconds: [], bought: new Set(), orders: 0, cancelled: 0, amount: 0 };
      agents.set(key, tally);
    }
    return tally;
  };
  const days = new Map<string, { date: string; ai: number; team: number; orders: number }>();
  for (let at = Number(from); at < Number(to); at += DAY) days.set(dhakaDay(at), { date: dhakaDay(at), ai: 0, team: 0, orders: 0 });

  const customers = new Set<string>();
  /** Since when the customer waits for anybody, and since when for a person. */
  const waiting = new Map<string, number>();
  const waitingForTeam = new Map<string, number>();
  const lastWriter = new Map<string, ReturnType<typeof agentOf>>();

  const readLine = (line: ReportLine) => {
    const id = String(line.conversationId);
    const at = Number(line.sentAt);
    const counts = at >= Number(from);
    if (line.from === "customer") {
      if (!waiting.has(id)) waiting.set(id, at);
      if (counts) customers.add(id);
      return;
    }
    const agent = agentOf(line);
    lastWriter.set(id, agent);
    let since = waiting.get(id);
    waiting.delete(id);
    if (agent.kind !== "ai") {
      // The AI's "our team will call" is not the answer they wait for. After a day it was settled by phone, or lost.
      const called = waitingForTeam.get(id);
      if (called !== undefined && at - called < DAY) since = Math.min(called, since ?? called);
      waitingForTeam.delete(id);
    }
    if (!counts) return;
    const tally = tallyOf(agent);
    tally.messages++;
    tally.served.add(id);
    if (since !== undefined) tally.seconds.push((at - since) / 1000);
    const day = days.get(dhakaDay(at));
    if (day) day[agent.kind === "ai" ? "ai" : "team"]++;
  };

  const readOrder = (order: ReportOrder) => {
    if (Number(order.at) < Number(from)) return;
    // The panel does not save who placed an order, so it counts for whoever wrote to the customer last.
    // Without any message it is the AI's: only the AI makes the drafts these orders come from.
    const ai = agentOf({ conversationId: "", from: "ai", sentAt: order.at });
    const tally = tallyOf(order.byAi ? ai : (lastWriter.get(order.conversationId) ?? ai));
    if (order.cancelled) {
      tally.cancelled++;
      return;
    }
    tally.orders++;
    tally.amount += order.amount;
    tally.bought.add(order.conversationId);
    const day = days.get(dhakaDay(order.at));
    if (day) day.orders++;
  };

  const events = [
    ...lines.map((line) => ({ at: Number(line.sentAt), run: () => readLine(line) })),
    ...teamCalls.map(({ conversationId, at }) => ({
      at: Number(at),
      run: () => void (waitingForTeam.has(conversationId) || waitingForTeam.set(conversationId, Number(at))),
    })),
    ...orders.map((order) => ({ at: Number(order.at), run: () => readOrder(order) })),
  ].sort((a, b) => a.at - b.at);
  for (const event of events) event.run();

  const sum = (tallies: Tally[]) => {
    const served = new Set(tallies.flatMap((t) => [...t.served]));
    const bought = new Set(tallies.flatMap((t) => [...t.bought]));
    const seconds = tallies.flatMap((t) => t.seconds);
    return {
      messages: tallies.reduce((n, t) => n + t.messages, 0),
      customers: served.size,
      answers: seconds.length,
      answerSeconds: median(seconds),
      /** Percent of answers given within five minutes. */
      quickRate: seconds.length ? Math.round((seconds.filter((s) => s <= QUICK_SECONDS).length / seconds.length) * 100) : null,
      orders: tallies.reduce((n, t) => n + t.orders, 0),
      cancelled: tallies.reduce((n, t) => n + t.cancelled, 0),
      amount: tallies.reduce((n, t) => n + t.amount, 0),
      /** Percent of the customers they answered who ordered. */
      successRate: served.size ? Math.round(([...bought].filter((id) => served.has(id)).length / served.size) * 1000) / 10 : null,
    };
  };
  const all = [...agents.values()];
  return {
    customers: customers.size,
    total: sum(all),
    ai: sum(all.filter((t) => t.kind === "ai")),
    team: sum(all.filter((t) => t.kind !== "ai")),
    people: all
      .filter((t) => t.kind !== "ai")
      .map((t) => ({ kind: t.kind, name: t.name, ...sum([t]) }))
      .sort((a, b) => b.orders - a.orders || b.messages - a.messages),
    days: [...days.values()],
  };
};

/** `calls` holds one entry per customer order: only the last result of each is kept. */
export const callResults = (calls: { ref: string; status: string; attempts?: number }[]) => {
  const results = { calls: 0, orders: 0, confirmed: 0, cancelled: 0, missed: 0, askedForPerson: 0, failed: 0 };
  const seen = new Set<string>();
  for (const { ref, status, attempts } of calls) {
    // A draft that became an order passes its call on.
    if (seen.has(ref)) continue;
    seen.add(ref);
    results.orders++;
    results.calls += attempts || 1;
    if (status === "CONFIRMED") results.confirmed++;
    else if (status === "CANCELLED") results.cancelled++;
    else if (status === "HOLD") results.askedForPerson++;
    // They missed the call and then confirmed in the chat.
    else if (isMissed(status) || status === "CONFIRMED_CHAT") results.missed++;
    else if (status === "FAILED") results.failed++;
  }
  return results;
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 366;

/** Whole days in Bangladesh time; `to` is the end of the last one. Null when the dates make no sense. */
export const readPeriod = (from: unknown, to: unknown): { from: Date; to: Date } | null => {
  if (typeof from !== "string" || typeof to !== "string" || !DATE.test(from) || !DATE.test(to)) return null;
  const start = Date.parse(`${from}T00:00:00+06:00`);
  const end = Date.parse(`${to}T00:00:00+06:00`) + DAY;
  if (!(end > start) || end - start > MAX_DAYS * DAY) return null;
  return { from: new Date(start), to: new Date(end) };
};
