import assert from "node:assert/strict";
import { test } from "node:test";
import { answerSeconds, median } from "../messenger/answerTime";

test("answer time runs from the first unanswered message, and skips what staff answered", () => {
  const at = (s: number) => new Date(s * 1000);
  const lines = [
    { conversationId: "a", from: "customer", sentAt: at(0) },
    { conversationId: "a", from: "customer", sentAt: at(2) },
    { conversationId: "b", from: "customer", sentAt: at(3) },
    { conversationId: "a", from: "ai", sentAt: at(6) },
    { conversationId: "a", from: "ai", sentAt: at(7) },
    { conversationId: "b", from: "admin", sentAt: at(60) },
    { conversationId: "b", from: "customer", sentAt: at(70) },
    { conversationId: "b", from: "ai", sentAt: at(80) },
  ];
  assert.deepEqual(answerSeconds(lines), [6, 10]);
  assert.equal(median([6, 10]), 8);
  assert.equal(median([]), null);
});
