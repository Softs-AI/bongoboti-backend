import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { isFromEngine } from "../calls/engine";
import { summarize } from "../calls/recent";
import { callbackTime, spokenTime, orderFromDraft, spokenItems, whyNotCallOrder, callForAi, fingerprintOf, waitForHours, whyNotCall } from "../calls/rules";

const now = Date.parse("2026-12-26T06:00:00Z"); // noon in Dhaka
const draft = (patch: object = {}) => ({
  status: "Pending",
  phoneNumber: "01712345678",
  deliveryAddress: "House 1",
  totalAmount: 1380,
  products: [{ productDetails: "a", quantity: 1 }],
  ...patch,
});
const called = (patch: object = {}) => ({
  ref: "x-1", status: "NO_ANSWER", attempts: 1, at: new Date(now - 60_000), fingerprint: fingerprintOf(draft()), ...patch,
});

test("customers are called only within the hours in Dhaka", () => {
  const at = (iso: string) => waitForHours(Date.parse(iso), 10, 21) / 3_600_000;
  assert.equal(at("2026-12-26T04:00:00Z"), 0); // 10:00
  assert.equal(at("2026-12-26T14:59:00Z"), 0); // 20:59
  assert.equal(at("2026-12-26T15:00:00Z"), 13); // 21:00, until 10:00
  assert.equal(at("2026-12-26T20:00:00Z"), 8); // 02:00
  assert.equal(at("2026-12-26T03:30:00Z"), 0.5);
});

test("a complete new order is called, an incomplete one is not", () => {
  assert.equal(whyNotCall(draft(), false, now), null);
  assert.match(whyNotCall(draft({ deliveryAddress: "" }), true, now)!, /address/);
  assert.match(whyNotCall(draft({ totalAmount: undefined }), true, now)!, /total/);
  assert.match(whyNotCall(draft({ status: "Cancelled" }), true, now)!, /pending/);
});

test("nobody is called twice about the same order, unless staff ask", () => {
  assert.match(whyNotCall(draft({ confirmationCall: called() }), false, now)!, /already/);
  assert.equal(whyNotCall(draft({ confirmationCall: called() }), true, now), null);
  // A changed order is new to the customer, up to the limit.
  assert.equal(whyNotCall(draft({ totalAmount: 2000, confirmationCall: called() }), false, now), null);
  assert.match(whyNotCall(draft({ totalAmount: 2000, confirmationCall: called({ attempts: 3 }) }), false, now)!, /several/);
});

test("a call on its way blocks another, a lost one does not", () => {
  assert.match(whyNotCall(draft({ confirmationCall: called({ status: "RINGING" }) }), true, now)!, /on its way/);
  assert.equal(whyNotCall(draft({ confirmationCall: called({ status: "RINGING", at: new Date(now - 3_600_000) }) }), true, now), null);
});

test("only the call engine's own fresh signature is accepted", () => {
  const body = Buffer.from('{"type":"call.updated"}');
  const sign = (secret: string, t = Math.floor(now / 1000)) =>
    `t=${t},v1=${createHmac("sha256", secret).update(`${t}.`).update(body).digest("hex")}`;
  assert.equal(isFromEngine(body, sign("s"), "s", now), true);
  assert.equal(isFromEngine(body, sign("other"), "s", now), false);
  assert.equal(isFromEngine(Buffer.from("{}"), sign("s"), "s", now), false);
  assert.equal(isFromEngine(body, sign("s", now / 1000 - 3600), "s", now), false);
  assert.equal(isFromEngine(body, sign(""), "", now), false);
  assert.equal(isFromEngine(body, undefined, "s", now), false);
});

test("the AI says confirmed only when the customer did", () => {
  assert.match(callForAi(called({ status: "CONFIRMED" }) as any), /confirmed/);
  for (const status of ["NO_ANSWER", "FAILED", "CANCELLED", "HOLD"]) assert.doesNotMatch(callForAi(called({ status }) as any), /confirmed it/);
  assert.equal(callForAi(undefined), "");
});

test("a customer may confirm in the chat after a missed or a failed call", () => {
  for (const status of ["FAILED", "NO_ANSWER", "REJECTED", "NO_INPUT", "HUNG_UP"]) assert.match(callForAi(called({ status }) as any), /confirm_order/);
  for (const status of ["CANCELLED", "HOLD", "CONFIRMED"]) assert.doesNotMatch(callForAi(called({ status }) as any), /confirm_order/);
  assert.match(callForAi(called({ status: "CONFIRMED_CHAT" }) as any), /confirmed it here/);
});

test("a placed order is called about only while it is pending with money due", () => {
  const order = { orderStatus: "Pending", dueAmount: 500, products: [] };
  assert.equal(whyNotCallOrder(order, true), null);
  assert.match(whyNotCallOrder({ ...order, orderStatus: "Shipped" }, true)!, /not pending/);
  assert.match(whyNotCallOrder({ ...order, dueAmount: 0 }, true)!, /nothing left to pay/);
  assert.match(whyNotCallOrder({ ...order, confirmationCall: { ref: "a-1", status: "RINGING", at: new Date() } }, true)!, /on its way/);
  assert.equal(whyNotCallOrder({ ...order, confirmationCall: { ref: "a-1", status: "NO_ANSWER", at: new Date() } }, true), null);
  assert.deepEqual(spokenItems([{ quantity: 2, productDetails: { name: "A" } }, { quantity: 1, productDetails: null }, { quantity: 1, name: "B" }]), ["২টি A", "B"]);
});

test("a website order is called once, and again only when nobody answered", () => {
  const order = (status?: string, attempts = 1) => ({
    orderStatus: "Pending", dueAmount: 500,
    ...(status ? { confirmationCall: { ref: "a-1", status, attempts, at: new Date(now - 60_000) } } : {}),
  });
  assert.equal(whyNotCallOrder(order(), false, 0, now), null);
  assert.match(whyNotCallOrder(order("NO_ANSWER"), false, 0, now)!, /already/);
  assert.equal(whyNotCallOrder(order("NO_ANSWER"), false, 1, now), null);
  assert.match(whyNotCallOrder(order("NO_ANSWER", 2), false, 1, now)!, /already/);
  for (const status of ["CONFIRMED", "CANCELLED", "HOLD", "FAILED"]) assert.match(whyNotCallOrder(order(status), false, 2, now)!, /already/);
});

test("the summary counts each call once", () => {
  const calls = ["CONFIRMED", "CONFIRMED_CHAT", "NO_INPUT", "CANCELLED", "HOLD", "FAILED", "RINGING"].map((status) => ({ status, at: new Date(now) }));
  assert.deepEqual(summarize(calls, now), { called: 7, confirmed: 1, cancelled: 1, askedForPerson: 1, missed: 2, failed: 1, active: 1 });
});

test("a confirmed draft becomes the order the customer agreed to, or none", () => {
  const p = (patch: object = {}) => ({ quantity: 2, productDetails: { _id: "a", name: "A", discountPrice: 1300, isAvailable: true, ...patch } });
  assert.deepEqual(orderFromDraft({ totalAmount: 2750, products: [p()] }), { products: [{ productId: "a", quantity: 2 }], delivery: "outside dhaka" });
  assert.equal((orderFromDraft({ totalAmount: 2680, products: [p()] }) as any).delivery, "inside dhaka");
  assert.match((orderFromDraft({ totalAmount: 2750, products: [p({ discountPrice: 1400 })] }) as any).problem, /prices changed/);
  assert.match((orderFromDraft({ totalAmount: 2750, products: [p({ isAvailable: false })] }) as any).problem, /out of stock/);
  assert.match((orderFromDraft({ totalAmount: 2750, products: [{ quantity: 1, productDetails: null }] }) as any).problem, /deleted/);
});

test("a call that got no further may be placed again: soon when it never left the server", () => {
  const order = (status: string, minutes: number) => ({
    orderStatus: "Pending",
    dueAmount: 100,
    confirmationCall: { ref: "r", status, attempts: 1, at: new Date(Date.now() - minutes * 60_000) },
  });
  const blocked = "A call to this customer is on its way already.";
  assert.equal(whyNotCallOrder(order("STARTING", 1), true), blocked);
  assert.equal(whyNotCallOrder(order("STARTING", 3), true), null);
  assert.equal(whyNotCallOrder(order("PENDING", 15), true), blocked);
  assert.equal(whyNotCallOrder(order("RINGING", 5), true), blocked);
  assert.equal(whyNotCallOrder(order("RINGING", 7), true), null);
});

test("a customer is called at the time they asked for, within the hours", () => {
  // 5 PM in Bangladesh.
  const now = Date.parse("2026-12-27T17:00:00+06:00");
  const ask = (time: unknown, until?: unknown) => callbackTime(time, until, now, 10, 21);
  assert.equal(Number(ask("2026-12-27 17:30")), now + 30 * 60 * 1000);
  assert.deepEqual([ask("2026-12-27 16:55"), ask("now"), ask("2026-12-27 16:00", "2026-12-27 18:00")].map(Number), [now, now, now]);
  assert.equal(spokenTime(ask("2026-12-28 10:30") as Date).replace(/\s/g, " "), "Mon, Dec 28, 10:30 AM");
  for (const [time, why] of [["2026-12-27 22:00", /between 10 AM and 9 PM/], ["2026-12-27 12:00", /over/], ["2027-02-01 12:00", /week/], ["5 tay", /YYYY/], [undefined, /YYYY/]] as const) {
    const answer = ask(time);
    assert.match("problem" in answer ? answer.problem : "", why);
  }
});
