import { test } from "node:test";
import assert from "node:assert/strict";
import { withTimeout } from "../Utils/withTimeout";

test("work that never ends is given up", async () => {
  await assert.rejects(withTimeout(new Promise(() => undefined), "too slow", 10), /too slow/);
  assert.equal(await withTimeout(Promise.resolve(1), "too slow", 10), 1);
});
