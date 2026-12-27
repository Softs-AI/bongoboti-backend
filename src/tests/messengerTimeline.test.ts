import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTimeline, pageOf, Sources } from "../messenger/timeline";

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 10, minute));
const card = (id: string) => ({ id, name: `Saree ${id}`, price: 1000, discountPrice: 900, mainImageUrl: `${id}.jpg` });
const item = (id: string, quantity = 1) => ({ id, name: `Saree ${id}`, image: "", price: 900, quantity });
const none: Sources = { startedAt: at(0), messages: [], activities: [], orders: [], notices: [] };
const build = (sources: Partial<Sources>) => buildTimeline({ ...none, ...sources }, Number(at(59)));
const kinds = (t: ReturnType<typeof build>) => t.events.map((e) => e.kind);
const outcome = (t: ReturnType<typeof build>) => Object.fromEntries(t.summary.products.map((p) => [p.id, p.outcome]));

test("what was chosen, changed, dropped and ordered", () => {
  const t = build({
    activities: [
      { _id: "1", kind: "draft", at: at(1), items: [item("A")] },
      // The address came later: the same goods, now with a total.
      { _id: "2", kind: "draft", at: at(2), items: [item("A")], total: 960 },
      { _id: "3", kind: "draft", at: at(3), items: [item("B", 2)], total: 1860 },
      { _id: "4", kind: "priced", at: at(8), items: [item("C")] },
      { _id: "5", kind: "priced", at: at(9), items: [item("C")] },
    ],
    orders: [{ _id: "o", orderId: "BB-1", orderStatus: "Cancelled", createdAt: at(5), totalAmount: 1860, products: [{ productId: "B", name: "Saree B", image: "b", price: 900, quantity: 2 }], trackingHistory: [{ time: at(5), message: "Order Created Successfully" }, { time: at(6), message: "Order Cancelled" }] }],
  });
  assert.deepEqual(kinds(t), ["started", "chose", "changed", "ordered", "step", "priced"]);
  assert.equal(t.events[1].total, 960);
  assert.deepEqual(t.events[2].removed?.map((i) => i.id), ["A"]);
  assert.deepEqual(outcome(t), { A: "not_ordered", B: "cancelled", C: "asked_only" });
});

test("before the history was kept, the order cards and the notices tell it", () => {
  const t = build({
    messages: [
      { _id: "a", mid: "m1", from: "ai", products: [card("A")], sentAt: at(1) },
      { _id: "b", mid: "m2", from: "ai", products: [card("B")], sentAt: at(2) },
      { _id: "c", mid: "m3", from: "customer", text: "eta koto?", replyToMid: "m2", products: [], sentAt: at(3) },
      { _id: "d", mid: "m4", from: "ai", products: [card("B"), card("A")], heard: "[order card sent: 2 x Saree B, 1 x Saree A, delivery 60 BDT, total 2760 BDT]", sentAt: at(4) },
    ],
    notices: [
      { _id: "n1", type: "confirmation_call", title: "No answer to the confirmation call", message: "", entityType: "conversation", createdAt: at(6) },
      { _id: "n2", type: "messenger_needs_human", title: "A Messenger customer has a question", message: "Rahim: Asks: is it cotton?", createdAt: at(7) },
      { _id: "n3", type: "messenger_needs_human", title: "Meta has paused messages from your Page", message: "x", createdAt: at(8) },
      { _id: "n4", type: "messenger_needs_human", title: "A Messenger customer needs a person", message: "Rahim: Meta did not accept the AI's reply: x", createdAt: at(9) },
    ],
    draft: { _id: "d", status: "Pending", updatedAt: at(4), totalAmount: 2760, products: [{ quantity: 1, productDetails: card("A") }, { quantity: 2, productDetails: card("B") }] },
  });
  assert.deepEqual(kinds(t), ["started", "shown", "asked", "chose", "call", "needs_person"]);
  assert.equal(t.events[1].items?.length, 2);
  assert.deepEqual(t.events[3].items?.map((i) => i.quantity), [2, 1]);
  assert.equal(t.events[5].text, "Asks: is it cotton?");
  assert.deepEqual(outcome(t), { A: "in_draft", B: "in_draft" });
});

test("each call is told once, with its result", () => {
  const call = { ref: "d-1", status: "CONFIRMED_CHAT", at: at(1) };
  const t = build({
    activities: [
      { _id: "1", kind: "call", ref: "d-1", status: "NO_ANSWER", at: at(1), endedAt: at(2), auto: true },
      { _id: "2", kind: "call", ref: "o-1", status: "CANCELLED", at: at(20), answeredAt: at(21), endedAt: at(23) },
      { _id: "3", kind: "call", ref: "o-2", status: "RINGING", at: at(30) },
    ],
    notices: [{ _id: "n", type: "confirmation_call", title: "No answer to the confirmation call", message: "", createdAt: at(2) }],
    orders: [{ _id: "o", orderId: "BB-1", orderStatus: "Confirmed", createdAt: at(4), products: [], confirmationCall: call }],
  });
  const calls = t.events.filter((e) => e.kind === "call");
  assert.deepEqual(calls.map((c) => c.call?.status), ["NO_ANSWER", "CANCELLED", "LOST"]);
  assert.deepEqual([calls[1].orderNumber, calls[1].call?.talkSeconds], ["BB-1", 120]);
  assert.equal(t.events.find((e) => e.kind === "ordered")?.confirmedBy, "chat");
  assert.deepEqual([t.summary.calls, t.summary.answered, t.summary.missed], [3, 1, 1]);
});

test("pages go back without gaps or repeats", () => {
  const { events } = build({ activities: Array.from({ length: 11 }, (_, i) => ({ _id: `${i}`, kind: "call_asked", at: at(i + 1), callAt: at(50) })) });
  const last = pageOf(events, undefined, 5);
  const middle = pageOf(events, last.events[0].id, 5);
  const first = pageOf(events, middle.events[0].id, 5);
  assert.deepEqual([...first.events, ...middle.events, ...last.events], events);
  assert.deepEqual([last.hasOlder, middle.hasOlder, first.hasOlder], [true, true, false]);
  assert.deepEqual(pageOf(events, "gone", 5), { events: [], hasOlder: false });
});
