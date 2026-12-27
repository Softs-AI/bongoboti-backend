import { test } from "node:test";
import assert from "node:assert/strict";
import { agentConduct, ChatLine, conductOf, readReview, Review, reviewRequest } from "../messenger/conduct";

const line = (id: string, from: string, text = "x", adminName = ""): ChatLine => ({ id, from, adminName, text, at: new Date(Number(id) * 1000) });
const chat = [line("1", "customer"), line("2", "ai"), line("3", "customer"), line("4", "admin", "x", "Rima")];

test("the model does not see the names of staff", () => {
  const sent = JSON.stringify(reviewRequest(chat, [line("0", "admin", "x", "Karim")]));
  assert.ok(!sent.includes("Rima") && !sent.includes("Karim"));
  assert.deepEqual(JSON.parse(reviewRequest(chat, [])[1].content).writers, ["W1", "W2"]);
});

test("an answer is matched to its messages and writers", () => {
  const review = readReview(
    '```json\n{"problems":[{"n":3,"kind":"rude"},{"n":3,"kind":"threat"},{"n":9,"kind":"rude"},{"n":1,"kind":"toString"}],"handling":[{"who":"W2","result":"well","why":"Clear"},{"who":"W1","result":"great"}]}\n```',
    chat,
  )!;
  assert.deepEqual(review.flags.map((f) => [f.messageId, f.who, f.n, f.kind]), [["3", "customer", 1, "threat"]]);
  assert.deepEqual(review.handling, [{ who: "staff:Rima", result: "well", why: "Clear" }]);
  assert.deepEqual(review.counts, [{ who: "customer", messages: 2 }, { who: "ai", messages: 1 }, { who: "staff:Rima", messages: 1 }]);
  assert.equal(readReview("I cannot do that", chat), null);
});

const wrote = (messages: number, bad: [number, Review["flags"][number]["kind"]][] = []): Pick<Review, "counts" | "flags"> => ({
  counts: [{ who: "customer", messages }],
  flags: bad.map(([n, kind]) => ({ messageId: "m", who: "customer", n, kind, at: new Date(0) })),
});

test("a customer starts at 100, loses points for bad messages and earns them back", () => {
  assert.equal(conductOf([wrote(5)])!.rating, 100);
  assert.equal(conductOf([wrote(5, [[4, "threat"]])])!.rating, 50);
  assert.equal(conductOf([wrote(1, [[0, "insult"]]), wrote(20)])!.rating, 85);
  assert.equal(conductOf([wrote(4, [[0, "threat"], [1, "threat"], [2, "threat"], [3, "rude"]])])!.rating, 0);
  assert.deepEqual(conductOf([wrote(2, [[0, "rude"], [1, "rude"]])])!.kinds, [{ kind: "rude", count: 2 }]);
  assert.equal(conductOf([{ counts: [{ who: "ai", messages: 3 }], flags: [] }]), null);
});

test("each customer counts once for an agent, by how it ended", () => {
  const review = (conversationId: string, result: "well" | "poorly", bad = false) => ({
    conversationId,
    counts: [{ who: "ai", messages: 3 }],
    flags: bad ? [{ messageId: "m", who: "ai", n: 0, kind: "rude" as const, at: new Date(0) }] : [],
    handling: [{ who: "ai", result, why: "" }],
  });
  const ai = agentConduct([review("a", "poorly", true), review("a", "well"), review("b", "poorly")]).get("ai")!;
  assert.deepEqual([ai.judged, ai.well, ai.poorly, ai.checked, ai.bad, ai.politeRate], [2, 1, 1, 9, 1, 88.8]);
  assert.deepEqual(ai.notes, [{ conversationId: "b", result: "poorly", why: "" }]);
});
