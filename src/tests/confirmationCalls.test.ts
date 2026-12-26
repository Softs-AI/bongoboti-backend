import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { isFromEngine } from "../calls/engine";
import { callForAi, fingerprintOf, waitForHours, whyNotCall } from "../calls/rules";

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
