import { test } from "node:test";
import assert from "node:assert/strict";
import { countCases } from "../messenger/cases";
import { dayStart, fits, isMarketing, readRule, render, retryAt, settle, waitForDay } from "../automation/rules";
import { likeness } from "../Utils/catalogueTools";

const base = { name: "Left checkout", trigger: "draft_left", action: "sms", text: "Hi {name}", delayMinutes: 60, dailyLimit: 20, conditions: [] };
const problem = (patch: object) => {
  const read = readRule({ ...base, ...patch });
  return "problem" in read ? read.problem : "";
};
/** An hour in Dhaka. */
const at = (hour: number) => Date.UTC(2026, 11, 28, hour - 6);

test("a sound rule is taken as it is, without anything extra", () => {
  const read = readRule({ ...base, enabled: true, byEmail: true, ruleId: "x" });
  assert.ok("rule" in read);
  assert.equal(read.rule.text, "Hi {name}");
  assert.equal(read.rule.byEmail, false);
  assert.equal("enabled" in read.rule, false);
});

test("a rule that cannot work is refused", () => {
  assert.match(problem({ name: " " }), /name/);
  assert.match(problem({ trigger: "nope" }), /starts/);
  assert.match(problem({ trigger: "low_stock", action: "sms" }), /does not fit/);
  assert.match(problem({ text: "Hi {nmae}" }), /\{nmae\} is not known/);
  assert.match(problem({ text: "a".repeat(301) }), /300/);
  assert.match(problem({ delayMinutes: 5 }), /30 minutes/);
  assert.match(problem({ trigger: "chat_quiet", action: "messenger", delayMinutes: 1430 }), /22 hours/);
  assert.match(problem({ trigger: "order_status" }), /status/);
  assert.match(problem({ dailyLimit: 0 }), /limit/);
  assert.match(problem({ conditions: [{ field: "district", op: "is", value: "Dhaka" }] }), /condition/);
  assert.match(problem({ conditions: [{ field: "total", op: "is", value: "5" }] }), /wrong way/);
  assert.match(problem({ conditions: [{ field: "total", op: "gte", value: "lots" }] }), /number/);
});

test("conditions compare amounts and words", () => {
  const facts = { total: "3000", district: "Dhaka" };
  assert.equal(fits([], {}), true);
  assert.equal(fits([{ field: "total", op: "gte", value: "3000" }], facts), true);
  assert.equal(fits([{ field: "total", op: "lte", value: "2999" }], facts), false);
  assert.equal(fits([{ field: "total", op: "lte", value: "100" }], {}), false);
  assert.equal(fits([{ field: "district", op: "is", value: " dhaka" }], facts), true);
  assert.equal(fits([{ field: "district", op: "not", value: "Dhaka" }], facts), false);
});

test("a message reads well when something is missing", () => {
  assert.equal(render("Hi {name}, {total} BDT.", { total: "3500" }), "Hi, 3,500 BDT.");
});

test("customers are written to by day only", () => {
  assert.equal(waitForDay(at(10)), 0);
  assert.ok(waitForDay(at(22)) > 0);
  assert.ok(waitForDay(at(7)) > 0);
  assert.equal(Number(dayStart(at(1))), at(0));
});

test("only what nobody asked for is marketing", () => {
  assert.equal(isMarketing({ trigger: "draft_left", action: "sms", delayMinutes: 60 }), true);
  assert.equal(isMarketing({ trigger: "draft_left", action: "notify", delayMinutes: 60 }), false);
  assert.equal(isMarketing({ trigger: "order_new", action: "sms", delayMinutes: 0 }), false);
  // Such as a review request.
  assert.equal(isMarketing({ trigger: "order_status", action: "sms", delayMinutes: 3 * 1440 }), true);
});

test("a failure is tried again only when surely nothing was sent, and not for ever", () => {
  assert.ok(retryAt(1, 0));
  assert.equal(retryAt(3, 0), null);
  assert.equal(settle({ did: "retry", note: "" }, 1, 0).set.status, "waiting");
  assert.deepEqual([settle({ did: "retry", note: "" }, 3, 0).set.status, settle({ did: "retry", note: "" }, 3, 0).failed], ["failed", true]);
  assert.equal(settle({ did: "fail", note: "" }, 1, 0).set.status, "failed");
  // Waiting for the morning costs no attempt.
  assert.equal(settle({ did: "later", at: new Date(5), note: "" }, 1, 0).set.attempts, 0);
});

test("products that share more are more alike", () => {
  const one = { optionIds: ["red", "silk"], productCategory: "saree", price: 3000 };
  const close = likeness(one, { optionIds: ["red", "silk"], productCategory: "saree", price: 3200 });
  assert.ok(close > likeness(one, { optionIds: ["red"], productCategory: "saree", price: 3000 }));
  assert.ok(close > likeness(one, { optionIds: [], productCategory: "bag", price: 3000 }));
});

test("cases are counted in the period they were opened and settled in", () => {
  const day = (n: number) => new Date(Date.UTC(2026, 11, n));
  const report = countCases(
    [
      { openedAt: day(1), closedAt: new Date(Number(day(1)) + 600_000), closedBy: "Rima" },
      { openedAt: day(2), closedAt: null },
      { openedAt: new Date(Number(day(1)) - 60_000), closedAt: day(1), closedBy: "Rima" },
    ],
    day(1),
    day(3),
  );
  assert.deepEqual([report.opened, report.settled], [2, 2]);
  assert.deepEqual(report.people.map((p) => [p.name, p.settled]), [["Rima", 2]]);
});
