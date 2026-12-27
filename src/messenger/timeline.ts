/** A Messenger customer's history, put together from everything on record. Without a database. */
import { isActive, isMissed } from "../calls/rules";
import { Stage, stageOf } from "./orderStages";

const MINUTE = 60 * 1000;
/** Cards sent closer together than this are one showing. */
const SHOWING_MS = 10 * MINUTE;
/** A notice about a call comes at its end, at most this long after its start. */
const CALL_LENGTH_MS = 25 * MINUTE;

export interface TimelineItem {
  id: string;
  name: string;
  image: string;
  price: number;
  quantity?: number;
}

export interface TimelineCall {
  /** One of the call engine's statuses, or "LOST" when it never reported a result. */
  status: string;
  reason: string;
  /** Unknown for calls from before the history was kept. */
  auto?: boolean;
  active: boolean;
  talkSeconds?: number;
}

export interface TimelineEvent {
  id: string;
  at: Date;
  kind: "started" | "shown" | "asked" | "priced" | "chose" | "changed" | "dropped" | "ordered" | "step" | "call" | "call_asked" | "needs_person";
  items?: TimelineItem[];
  /** Taken out by a change. */
  removed?: TimelineItem[];
  total?: number;
  text?: string;
  orderNumber?: string;
  confirmedBy?: "call" | "chat";
  call?: TimelineCall;
  callAt?: Date;
}

export type Outcome = "ordered" | "cancelled" | "in_draft" | "not_ordered" | "asked_only";

export interface TimelineProduct extends TimelineItem {
  outcome: Outcome;
  orderNumber?: string;
  at: Date;
}

export interface Sources {
  startedAt: Date;
  /** Only those with products, and the customer's answers to them; oldest first. */
  messages: any[];
  activities: any[];
  /** The draft with its products filled in, while there is one. */
  draft?: any;
  orders: any[];
  /** Panel notices about calls and needed persons: all there is about the time before activities were kept. */
  notices: any[];
}

const LOST_ORDER: (Stage | undefined)[] = ["cancelled", "returned", "refunded", "failed"];
/** The order itself is shown already. */
const PLACED = "Order Created Successfully";

const NOTICE_STATUS: Record<string, string> = {
  "No answer to the confirmation call": "NO_ANSWER",
  "Order confirmed by phone": "CONFIRMED",
  "Order cancelled by phone": "CANCELLED",
  "Confirmation call failed": "FAILED",
  "A customer asked for a person in the call": "HOLD",
};

const keyOf = (item: Pick<TimelineItem, "id" | "name">) => item.id || item.name.trim().toLowerCase();
const signature = (items: TimelineItem[]) => JSON.stringify(items.map((i) => [keyOf(i), i.quantity ?? 1]).sort());

const fromCard = (p: any): TimelineItem => ({ id: p.id ?? "", name: p.name ?? "", image: p.mainImageUrl ?? "", price: p.discountPrice || p.price || 0 });

/** The order card's note keeps the quantities; see sendOrder in queue.ts. */
const orderCardOf = (message: any): { items: TimelineItem[]; total: number } | null => {
  const [, lines, total] = /^\[order card sent: (.*), delivery \d+ BDT, total (\d+) BDT\]$/s.exec(message.heard ?? "") ?? [];
  if (!lines) return null;
  const quantityOf = (name: string) => {
    const before = `, ${lines}`.split(` x ${name}`)[0];
    return Number(/, (\d+)$/.exec(before)?.[1] ?? 1);
  };
  return { items: message.products.map((p: any) => ({ ...fromCard(p), quantity: quantityOf(p.name) })), total: Number(total) };
};

const messageEvents = (messages: any[]): TimelineEvent[] => {
  const events: TimelineEvent[] = [];
  const byMid = new Map(messages.filter((m) => m.mid).map((m) => [m.mid, m]));
  let lastShown: TimelineEvent | undefined;
  for (const m of messages) {
    const base = { id: String(m._id), at: m.sentAt };
    if (m.from === "customer") {
      const about = byMid.get(m.replyToMid);
      if (about?.products?.length) events.push({ ...base, kind: "asked", items: about.products.map(fromCard), text: m.text || m.heard || "" });
      lastShown = undefined;
      continue;
    }
    if (!m.products?.length) continue;
    const card = orderCardOf(m);
    if (card) {
      events.push({ ...base, kind: "chose", ...card });
      lastShown = undefined;
    } else if (lastShown && Number(m.sentAt) - Number(lastShown.at) < SHOWING_MS) {
      const known = new Set(lastShown.items!.map(keyOf));
      lastShown.items!.push(...m.products.map(fromCard).filter((p: TimelineItem) => !known.has(keyOf(p))));
    } else {
      lastShown = { ...base, kind: "shown", items: m.products.map(fromCard) };
      events.push(lastShown);
    }
  }
  return events;
};

const callEvents = ({ activities, draft, orders, notices }: Sources, now: number): TimelineEvent[] => {
  const calls = new Map<string, { at: Date; endedAt?: Date; event: TimelineEvent }>();
  const add = (ref: string, c: any, orderNumber?: string) => {
    if (!ref || calls.has(ref)) return;
    const active = isActive(c, now);
    // Said yes in the chat after a call that brought no answer.
    const status = c.status === "CONFIRMED_CHAT" ? "NO_ANSWER" : c.status;
    const over = !["STARTING", "PENDING", "DIALING", "RINGING", "ANSWERED", "WAITING_FOR_INPUT"].includes(status);
    const talkSeconds = c.answeredAt && c.endedAt ? Math.round((Number(c.endedAt) - Number(c.answeredAt)) / 1000) : undefined;
    calls.set(ref, {
      at: c.at,
      endedAt: c.endedAt,
      event: {
        id: `call-${ref}`,
        at: c.at,
        kind: "call",
        ...(orderNumber ? { orderNumber } : {}),
        call: { status: over || active ? status : "LOST", reason: c.reason ?? "", auto: c.auto, active, ...(talkSeconds ? { talkSeconds } : {}) },
      },
    });
  };
  const numberOf = new Map(orders.map((o) => [String(o._id), o.orderId]));
  for (const a of activities) if (a.kind === "call") add(a.ref, a, numberOf.get(String(a.ref).split("-")[0]));
  for (const o of orders) if (o.confirmationCall?.at) add(o.confirmationCall.ref, o.confirmationCall, numberOf.get(String(o.confirmationCall.ref).split("-")[0]));
  if (draft?.confirmationCall?.at) add(draft.confirmationCall.ref, draft.confirmationCall);

  const known = [...calls.values()];
  const old = notices.flatMap((n): TimelineEvent[] => {
    const status = NOTICE_STATUS[n.title];
    const at = Number(n.createdAt);
    const isKnown = known.some((c) => at >= Number(c.at) - MINUTE && at <= Number(c.endedAt ?? Number(c.at) + CALL_LENGTH_MS) + MINUTE);
    if (!status || isKnown) return [];
    return [{ id: String(n._id), at: n.createdAt, kind: "call", ...(n.entityType === "order" ? { orderNumber: n.entityId } : {}), call: { status, reason: "", active: false } }];
  });
  return [...known.map((c) => c.event), ...old];
};

const orderEvents = (order: any): TimelineEvent[] => {
  const id = String(order._id);
  const how = order.confirmationCall?.status;
  const placed: TimelineEvent = {
    id,
    at: order.createdAt,
    kind: "ordered",
    orderNumber: order.orderId,
    total: order.totalAmount,
    items: (order.products ?? []).map((p: any) => ({ id: p.productId ?? "", name: p.name, image: p.image ?? "", price: p.discountPrice || p.price || 0, quantity: p.quantity })),
    ...(how === "CONFIRMED_CHAT" ? { confirmedBy: "chat" as const } : how === "CONFIRMED" ? { confirmedBy: "call" as const } : {}),
  };
  const steps = (order.trackingHistory ?? [])
    .filter((h: any) => h?.message && h.message !== PLACED)
    .map((h: any, i: number): TimelineEvent => ({
      id: `${id}-${i}`,
      // The first line is written a moment before the order.
      at: Number(h.time) > Number(order.createdAt) ? h.time : order.createdAt,
      kind: "step",
      orderNumber: order.orderId,
      text: h.message,
    }));
  return [placed, ...steps];
};

/** Trouble of ours, not something the customer did; see replyJob.ts and queue.ts. */
const OUR_TROUBLE = /^(Meta did not accept|The AI (did not answer|had no answer|reply stopped)|Too many AI replies)/;

const personEvents = (notices: any[]): TimelineEvent[] =>
  notices
    // The others are about the Page, or shown as a call.
    .filter((n) => n.type === "messenger_needs_human" && !NOTICE_STATUS[n.title] && !/^Meta has paused/.test(n.title))
    .map((n): TimelineEvent => ({ id: String(n._id), at: n.createdAt, kind: "needs_person", text: String(n.message).replace(/^[^:]*: /, "") }))
    .filter((e) => !OUR_TROUBLE.test(e.text!));

/** Says what a saved order changed, and leaves out saving the same one again. */
const withChanges = (events: TimelineEvent[]): TimelineEvent[] => {
  let before: TimelineEvent | undefined;
  let last = "";
  let priced = "";
  return events.flatMap((e) => {
    if (e.kind === "ordered" || e.kind === "dropped") {
      before = undefined;
      last = priced = "";
    }
    if (e.kind === "priced") {
      const sign = signature(e.items!);
      const isSame = sign === priced;
      priced = sign;
      return isSame ? [] : [e];
    }
    if (e.kind !== "chose") return [e];
    const sign = signature(e.items!);
    // The same goods with an address or a new one: only the total differs.
    if (before && sign === last) {
      if (e.total) before.total = e.total;
      return [];
    }
    const now = new Set(e.items!.map(keyOf));
    const removed = before?.items!.filter((i) => !now.has(keyOf(i))) ?? [];
    before = { ...e, kind: before ? "changed" : "chose", ...(removed.length ? { removed } : {}) };
    last = sign;
    return [before];
  });
};

/** What became of each product the customer showed interest in, the latest first. */
const outcomes = (events: TimelineEvent[], draft: any, orders: any[]): TimelineProduct[] => {
  const products = new Map<string, TimelineProduct>();
  const lost = new Set(orders.filter((o) => LOST_ORDER.includes(stageOf(o))).map((o) => o.orderId));
  const put = (item: TimelineItem, at: Date, outcome: Outcome, orderNumber?: string) => {
    const old = products.get(keyOf(item));
    // Asking again about something bought does not undo the order.
    if (outcome === "asked_only" && old) return;
    products.set(keyOf(item), { ...item, image: item.image || old?.image || "", at, outcome, ...(orderNumber ? { orderNumber } : {}) });
  };
  const leaveDraft = () => products.forEach((p) => p.outcome === "in_draft" && (p.outcome = "not_ordered"));
  for (const e of events) {
    if (e.kind === "asked" || e.kind === "priced") e.items!.forEach((i) => put(i, e.at, "asked_only"));
    if (e.kind === "dropped") leaveDraft();
    if (e.kind === "chose" || e.kind === "changed") {
      leaveDraft();
      e.items!.forEach((i) => put(i, e.at, "in_draft"));
    }
    if (e.kind === "ordered") {
      leaveDraft();
      e.items!.forEach((i) => put(i, e.at, lost.has(e.orderNumber) ? "cancelled" : "ordered", e.orderNumber));
    }
  }
  if (draft?.status !== "Pending") leaveDraft();
  return [...products.values()].sort((a, b) => Number(b.at) - Number(a.at));
};

export const buildTimeline = (sources: Sources, now = Date.now()) => {
  const { startedAt, messages, activities, draft, orders, notices } = sources;
  const drafted = (draft?.products ?? []).filter((l: any) => l.productDetails).map((l: any) => ({ ...fromCard(l.productDetails), quantity: l.quantity }));
  const all: TimelineEvent[] = [
    ...messageEvents(messages),
    ...activities
      .filter((a) => a.kind !== "call")
      .map((a): TimelineEvent => ({
        id: String(a._id),
        at: a.at,
        kind: a.kind === "draft" ? "chose" : a.kind,
        ...(a.items?.length ? { items: a.items } : {}),
        ...(a.total ? { total: a.total } : {}),
        ...(a.callAt ? { callAt: a.callAt } : {}),
      })),
    // Saved before activities were kept. The same goods again are left out below.
    ...(drafted.length ? [{ id: `draft-${draft._id}`, at: draft.updatedAt, kind: "chose" as const, items: drafted, ...(draft.totalAmount ? { total: draft.totalAmount } : {}) }] : []),
    ...orders.flatMap(orderEvents),
    ...callEvents(sources, now),
    ...personEvents(notices),
  ];
  all.sort((a, b) => Number(a.at) - Number(b.at));
  const first = all[0]?.at;
  const events = withChanges([{ id: "started", at: first < startedAt ? first : startedAt, kind: "started" }, ...all]);
  const calls = events.flatMap((e) => (e.call && !e.call.active ? [e.call.status] : []));
  return {
    events,
    summary: {
      orders: orders.map((o) => ({ orderNumber: o.orderId, status: o.orderStatus, total: o.totalAmount, stage: stageOf(o) })),
      calls: calls.length,
      answered: calls.filter((s) => ["CONFIRMED", "CANCELLED", "HOLD", "NO_INPUT", "HUNG_UP", "INVALID_INPUT"].includes(s)).length,
      missed: calls.filter((s) => isMissed(s) && !["NO_INPUT", "HUNG_UP", "INVALID_INPUT"].includes(s)).length,
      products: outcomes(events, draft, orders),
    },
  };
};

/** The part before an event, newest last. Without `before`: the end. */
export const pageOf = (events: TimelineEvent[], before: string | undefined, size: number) => {
  const end = before ? events.findIndex((e) => e.id === before) : events.length;
  const start = Math.max(0, end - size);
  return { events: events.slice(start, Math.max(end, 0)), hasOlder: start > 0 };
};
