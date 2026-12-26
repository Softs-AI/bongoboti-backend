import { test } from "node:test";
import assert from "node:assert/strict";
import { callResults, performance, readPeriod } from "../messenger/performance";

const { from, to } = readPeriod("2026-12-01", "2026-12-02")!;
const at = (minutes: number) => new Date(Number(from) + minutes * 60_000);
const line = (conversationId: string, who: string, minutes: number, adminName = "") => ({ conversationId, from: who, adminName, sentAt: at(minutes) });
const run = (patch: Partial<Parameters<typeof performance>[0]>) => performance({ lines: [], teamCalls: [], orders: [], ...patch }, from, to);

test("the AI and each person get their own messages and answer times", () => {
  const report = run({
    lines: [
      line("a", "customer", 0), line("a", "ai", 1), line("a", "ai", 1),
      line("b", "customer", 0), line("b", "customer", 5), line("b", "admin", 10, "Rima"),
      line("c", "customer", 0), line("c", "page", 2),
    ],
  });
  assert.equal(report.customers, 3);
  assert.deepEqual([report.ai.messages, report.ai.customers, report.ai.answerSeconds], [2, 1, 60]);
  const rima = report.people.find((p) => p.name === "Rima")!;
  assert.deepEqual([rima.messages, rima.answerSeconds, rima.quickRate], [1, 600, 0]);
  assert.equal(report.people.find((p) => p.kind === "page")!.answerSeconds, 120);
  assert.equal(report.team.customers, 2);
});

test("after the AI called the team, the person's time runs from that call", () => {
  const lines = [line("a", "customer", 0), line("a", "ai", 1), line("a", "admin", 31, "Rima")];
  assert.equal(run({ lines, teamCalls: [{ conversationId: "a", at: at(1) }] }).people[0].answerSeconds, 1800);
  assert.equal(run({ lines }).people[0].answerSeconds, null);
});

test("a call for the team that is older than a day does not count", () => {
  const lines = [line("a", "customer", 0), line("a", "ai", 1), line("a", "customer", 1500), line("a", "admin", 1502, "Rima")];
  assert.equal(run({ lines, teamCalls: [{ conversationId: "a", at: at(1) }] }).people[0].answerSeconds, 120);
});

test("an order counts for the AI, or for whoever wrote last before it", () => {
  const order = { amount: 1000, byAi: false, cancelled: false };
  const report = run({
    lines: [
      line("a", "ai", 1), line("a", "admin", 2, "Rima"), line("a", "ai", 9),
      line("b", "admin", 2, "Rima"), line("c", "ai", 1), line("d", "admin", 1, "Rima"),
    ],
    orders: [
      { ...order, conversationId: "a", at: at(5) },
      { ...order, conversationId: "b", at: at(5), byAi: true },
      { ...order, conversationId: "c", at: at(5) },
      { ...order, conversationId: "d", at: at(5), cancelled: true },
    ],
  });
  const [rima] = report.people;
  assert.deepEqual([rima.orders, rima.cancelled, rima.amount, rima.successRate], [1, 1, 1000, 33.3]);
  assert.equal(report.ai.orders, 2);
  assert.deepEqual([report.total.orders, report.total.amount], [3, 3000]);
  assert.equal(report.days[0].orders, 3);
});

test("what happened before the period only sets the scene", () => {
  const report = run({
    lines: [line("a", "customer", -10), line("a", "ai", 5), line("b", "admin", -5, "Rima")],
    orders: [{ conversationId: "b", at: at(1), amount: 500, byAi: false, cancelled: false }],
  });
  assert.equal(report.customers, 0);
  assert.equal(report.ai.answerSeconds, 900);
  assert.deepEqual([report.people[0].orders, report.people[0].messages, report.people[0].successRate], [1, 0, null]);
  assert.deepEqual(report.days.map((d) => [d.date, d.ai]), [["2026-12-01", 1], ["2026-12-02", 0]]);
});

test("a call that went from the draft to the order counts once", () => {
  const results = callResults([
    { ref: "1", status: "CONFIRMED", attempts: 2 }, { ref: "1", status: "CONFIRMED", attempts: 2 },
    { ref: "2", status: "NO_ANSWER", attempts: 1 }, { ref: "3", status: "CONFIRMED_CHAT", attempts: 1 },
    { ref: "4", status: "HOLD" }, { ref: "5", status: "CANCELLED" }, { ref: "6", status: "FAILED" },
  ]);
  assert.deepEqual(results, { calls: 7, orders: 6, confirmed: 1, cancelled: 1, missed: 2, askedForPerson: 1, failed: 1 });
});

test("a period is whole days in Bangladesh, and wrong dates are refused", () => {
  assert.equal(from.toISOString(), "2026-11-30T18:00:00.000Z");
  assert.equal(readPeriod("2026-12-02", "2026-12-01"), null);
  assert.equal(readPeriod("2020-01-01", "2026-12-01"), null);
  assert.equal(readPeriod("2026-13-01", "2026-13-02"), null);
  assert.equal(readPeriod({ $gt: "" }, "2026-12-01"), null);
});
