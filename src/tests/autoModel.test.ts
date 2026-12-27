import { test } from "node:test";
import assert from "node:assert/strict";
import { autoPlan, kindOfWork } from "../assistant/autoModel";

const is = (kind: string, messages: string[]) =>
  messages.forEach((m) => assert.equal(kindOfWork(m), kind, m));

test("looking something up is light work", () => {
  is("light", ["hello", "pending order gulo dekhao", "গত ৭ দিনের বিক্রি কেমন হলো?", "ajker order koyta?", "Show products that are running low on stock"]);
});

test("a change is prepared by a stronger model, and so is a bare yes", () => {
  is("change", ["EID20 name 20% coupon banao", "sob pending order confirm koro", "এই প্রোডাক্টের দাম কমাও", "delete this banner", "ha", "ঠিক আছে"]);
  assert.equal(kindOfWork("eita dekho", 1), "change");
});

test("advice, reports and long messages are deep work", () => {
  is("deep", ["sales barabo kivabe?", "আজকে কী কী কাজ বাকি আছে?", "এই মাসে বিক্রি কম কেন?", "write a description for the blue saree", "a ".repeat(200)]);
});

test("a light message that keeps needing lookups moves to the deep plan", () => {
  const plan = autoPlan("pending order gulo dekhao");
  const user = { role: "user" };
  const round = [{ role: "assistant" }, { role: "tool" }];
  const first = plan([user]);
  assert.equal(first.steps[0].model, "gemini-3.5-flash-lite");
  // Rounds of an earlier message do not count.
  assert.equal(plan([user, ...round, ...round, user, ...round]), first);
  assert.notEqual(plan([user, ...round, ...round]), first);
});
