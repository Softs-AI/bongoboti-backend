import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { limitRestMs } from "../assistant/keyQuota";
import { firstAnswer, wakeAllModels } from "../assistant/modelRace";

beforeEach(wakeAllModels);

type Plan = Record<string, { after?: number; status?: number; restMs?: number; fails?: boolean }>;

const race = (models: string[], plan: Plan, options: { hedgeMs?: number; giveUpMs?: number } = {}) => {
  const asked: string[] = [];
  const aborted: string[] = [];
  const answer = firstAnswer(
    models,
    (model, signal) => {
      asked.push(model);
      const { after = 0, status, restMs, fails } = plan[model];
      return new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => (status || fails ? reject({ status, restMs, model }) : resolve(model)), after);
        signal.addEventListener("abort", () => { clearTimeout(timer); aborted.push(model); });
      });
    },
    { scope: "key", hedgeMs: 30, giveUpMs: 400, timedOut: () => new Error("too late"), ...options },
  );
  return { answer, asked, aborted };
};

test("the wanted model answers alone when it is quick", async () => {
  const { answer, asked } = race(["a", "b"], { a: {}, b: {} });
  assert.deepEqual([await answer, asked], ["a", ["a"]]);
});

test("a used-up limit switches to the next model at once, and the model rests", async () => {
  const plan = { a: { status: 429 }, b: { status: 429 }, c: {} };
  const first = race(["a", "b", "c"], plan);
  assert.deepEqual([await first.answer, first.asked], ["c", ["a", "b", "c"]]);
  const second = race(["a", "b", "c"], plan);
  assert.deepEqual([await second.answer, second.asked], ["c", ["c"]]);
});

test("a slow model gets company, the quicker one wins and the slow one is stopped", async () => {
  const plan = { slow: { after: 300 }, quick: {} };
  const first = race(["slow", "quick"], plan);
  assert.deepEqual([await first.answer, first.aborted], ["quick", ["slow"]]);
  // The next request does not wait for it again.
  assert.deepEqual([await race(["slow", "quick"], plan).answer, race(["slow", "quick"], plan).asked], ["quick", ["quick"]]);
});

test("a slow model is still used when the others fail", async () => {
  assert.equal(await race(["slow", "b"], { slow: { after: 80 }, b: { status: 429 } }).answer, "slow");
});

test("a refused key ends it at once, and so does a request two models refuse", async () => {
  const key = race(["a", "b"], { a: { status: 401 }, b: {} });
  await assert.rejects(key.answer, { status: 401 });
  assert.deepEqual(key.asked, ["a"]);
  const request = race(["a", "b", "c"], { a: { status: 400 }, b: { status: 400 }, c: {} });
  await assert.rejects(request.answer, { status: 400 });
  assert.deepEqual(request.asked, ["a", "b"]);
});

test("the wanted model's own failure is reported, and nobody waits past the limit", async () => {
  await assert.rejects(race(["a", "b"], { a: { status: 429 }, b: { status: 404 } }).answer, { status: 429, model: "a" });
  await assert.rejects(race(["a"], { a: { after: 5000 } }, { giveUpMs: 60 }).answer, /too late/);
});

test("how long a limit lasts is read from Google's error", () => {
  const error = (message: string, details: unknown[] = []) => [{ error: { message, details } }];
  assert.equal(limitRestMs(error("free_tier_requests, limit: 15", [{ retryDelay: "34s" }])), 35_000);
  assert.equal(limitRestMs(error("limit: 20", [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }])), 3_600_000);
  assert.equal(limitRestMs(error("generate_content_free_tier_requests, limit: 0")), 21_600_000);
  assert.equal(limitRestMs(error("Too many")), undefined);
});
