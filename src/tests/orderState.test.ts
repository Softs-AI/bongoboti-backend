import { test } from "node:test";
import assert from "node:assert/strict";
import { countOrders, groupOf, isLikely } from "../messenger/orderState";

test("every status falls in one group, and an unknown one is on its way", () => {
  assert.deepEqual(["Pending", "Parcel Sent", "In Courier", "Something new", "Delivered", "Cancelled", "Refunded"].map(groupOf), [
    "pending", "progress", "progress", "progress", "delivered", "lost", "lost",
  ]);
});

test("orders are counted, and only delivered ones count as bought", () => {
  const counts = countOrders([
    { orderStatus: "Pending", totalAmount: 100 },
    { orderStatus: "Confirmed", totalAmount: 200 },
    { orderStatus: "Delivered", totalAmount: 400 },
    { orderStatus: "Cancelled", totalAmount: 800 },
  ]);
  assert.deepEqual(counts, { total: 4, pending: 1, progress: 1, delivered: 1, lost: 1, openAmount: 300, deliveredAmount: 400 });
});

test("about to order: lately, and without a draft or an open order", () => {
  const now = Date.UTC(2026, 11, 28);
  const chat = { stage: "ordering", lastCustomerMessageAt: new Date(now - 3600_000), hasDraft: false };
  assert.equal(isLikely(chat, [], now), true);
  assert.equal(isLikely(chat, ["Delivered"], now), true);
  assert.equal(isLikely(chat, ["Pending"], now), false);
  assert.equal(isLikely({ ...chat, hasDraft: true }, [], now), false);
  assert.equal(isLikely({ ...chat, stage: "looking" }, [], now), false);
  assert.equal(isLikely({ ...chat, lastCustomerMessageAt: new Date(now - 8 * 86400_000) }, [], now), false);
});
