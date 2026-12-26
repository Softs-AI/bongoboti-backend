import { test } from "node:test";
import assert from "node:assert/strict";
import { runAgent, strangeCodes } from "../messenger/agent";
import { answerConversation, HANDOVER_TEXT, HANDOVER_TEXT_LATIN, ReplyDeps } from "../messenger/replyJob";

const job = { conversationId: "c", messageId: "m1" };

const setup = (patch: Partial<ReplyDeps> = {}) => {
  const log = { texts: [] as string[], cards: 0, handovers: [] as string[], saved: [] as string[] };
  const deps: ReplyDeps = {
    isAiOn: async () => true,
    unanswered: async () => [{ id: "m1", text: "hi", attachments: [] }],
    aiRepliesLastHour: async () => 0,
    think: async () => ({ text: "hello", cards: [] }),
    typing: async () => undefined,
    sendText: async (_c, text) => { log.texts.push(text); },
    sendCards: async () => { log.cards++; },
    markAnswered: async (_c, id) => { log.saved.push(id); },
    handover: async (_c, reason) => { log.handovers.push(reason); return true; },
    readFiles: async () => undefined,
    ...patch,
  };
  return { deps, log };
};

test("a normal message gets one reply", async () => {
  const { deps, log } = setup();
  assert.equal(await answerConversation(job, deps), "sent");
  assert.deepEqual(log.texts, ["hello"]);
  assert.deepEqual(log.saved, ["m1"]);
});

test("nothing is said when AI is off, or a newer message or nothing is waiting", async () => {
  for (const patch of [
    { isAiOn: async () => false },
    { unanswered: async () => [] },
    { unanswered: async () => [{ id: "m1", text: "a", attachments: [] }, { id: "m2", text: "b", attachments: [] }] },
    { unanswered: async () => [{ id: "m1", text: "", attachments: [{ type: "sticker", url: "" }] }] },
  ]) {
    const { deps, log } = setup(patch);
    assert.equal(await answerConversation(job, deps), "skipped");
    assert.deepEqual([log.texts, log.handovers], [[], []]);
  }
});

test("a reply is dropped when a message arrives or staff take over meanwhile", async () => {
  let thought = false;
  const think = async () => { thought = true; return { text: "stale", cards: [] }; };
  for (const patch of [
    { think, unanswered: async () => [{ id: thought ? "m2" : "m1", text: "a", attachments: [] }] },
    { think, isAiOn: async () => !thought },
  ]) {
    thought = false;
    const { deps, log } = setup(patch);
    assert.equal(await answerConversation(job, deps), "skipped");
    assert.deepEqual(log.texts, []);
  }
});

test("a photo or voice message that was read gets an answer", async () => {
  const { deps, log } = setup({ unanswered: async () => [{ id: "m1", text: "", attachments: [{ type: "audio", url: "u" }] }] });
  assert.equal(await answerConversation(job, deps), "sent");
  assert.deepEqual([log.texts, log.handovers], [["hello"], []]);
});

test("the hourly limit is told to the customer only once", async () => {
  const { deps, log } = setup({ aiRepliesLastHour: async () => 30, handover: async () => false });
  await answerConversation(job, deps);
  assert.deepEqual(log.texts, []);
});

test("unreadable files, limits, failures and empty replies go to a person", async () => {
  const cases: { patch: Partial<ReplyDeps>; text?: string }[] = [
    // The question often comes right after the photo.
    { text: HANDOVER_TEXT, patch: { readFiles: async () => "video", unanswered: async () => [{ id: "m0", text: "", attachments: [{ type: "video", url: "u" }] }, { id: "m1", text: "দাম কত?", attachments: [] }] } },
    { patch: { aiRepliesLastHour: async () => 30 } },
    { patch: { think: async () => { throw new Error("down"); } } },
    { patch: { think: async () => ({ text: " ", cards: [] }) } },
    { patch: { think: async () => ({ text: "", cards: [], handover: "wants a person" }) } },
  ];
  for (const { patch, text } of cases) {
    const { deps, log } = setup(patch);
    assert.equal(await answerConversation(job, deps), "handover");
    assert.equal(log.handovers.length, 1);
    assert.deepEqual(log.texts, [text ?? HANDOVER_TEXT_LATIN]);
  }
});

test("an admin is told even when Meta refuses to send", async () => {
  const { deps, log } = setup({ sendText: async () => { throw new Error("window closed"); } });
  assert.equal(await answerConversation(job, deps), "handover");
  assert.equal(log.handovers.length, 1);
});

/* agent */
const clientOf = (...replies: any[]) => {
  const seen: any[] = [];
  return { seen, client: { chat: { completions: { create: async (args: any) => {
    seen.push(JSON.parse(JSON.stringify(args)));
    return { choices: [{ message: replies.shift() }] };
  } } } } };
};
const callOf = (name: string, args: object) => ({ id: name, type: "function", extra_content: { google: { thought_signature: "sig" } }, function: { name, arguments: JSON.stringify(args) } });
const tools = {
  search: async (q: unknown) => ({ content: `found ${q}` }),
  details: async () => ({ content: "" }),
  show: () => ({ content: "shown", shown: [{ id: "A" } as any] }),
  quote: async () => ({ content: "100 BDT" }),
  saveDraft: async () => ({ content: "saved" }),
  tellTeam: async () => undefined,
  confirm: async () => ({ content: "Confirmed." }),
};
const base = { model: "m", shopFacts: "Delivery in 3 days", catalogue: "- Fabric: Silk", orderState: "Nothing is saved yet.", askedTeam: "", orderNumbers: ["BB-000123"], history: [{ role: "user" as const, content: "hi" }], tools };

test("the agent uses tools, returns cards and sends Gemini's signature back", async () => {
  const { client, seen } = clientOf(
    { content: null, tool_calls: [callOf("search_products", { query: "red" })] },
    { content: null, tool_calls: [callOf("show_products", { product_ids: ["A"] })] },
    { content: "Here you go" },
  );
  const result = await runAgent({ ...base, client });
  assert.equal(result.text, "Here you go");
  assert.equal(result.cards.length, 1);
  for (const known of [/Delivery in 3 days/, /Fabric: Silk/, /order now: Nothing is saved yet/]) assert.match(seen[0].messages[0].content, known);
  const sent = seen[1].messages;
  assert.equal(sent[sent.length - 2].tool_calls[0].extra_content.google.thought_signature, "sig");
  assert.equal(sent[sent.length - 1].content, "found red");
});

test("asking for a person ends the run with the reason", async () => {
  const { client } = clientOf({ content: null, tool_calls: [callOf("request_human", { reason: "refund" })] });
  assert.equal((await runAgent({ ...base, client })).handover, "refund");
});

test("the AI knows that the team was called already", async () => {
  const { client, seen } = clientOf({ content: "ok" }, { content: "ok" });
  await runAgent({ ...base, client });
  assert.match(seen[0].messages[0].content, /has not been called/);
  await runAgent({ ...base, client, askedTeam: "wants a refund" });
  assert.match(seen[1].messages[0].content, /already knows and will call this customer: "wants a refund"/);
});

test("a question for the team does not stop the AI", async () => {
  const asked: string[] = [];
  const { client } = clientOf(
    { content: null, tool_calls: [callOf("tell_team", { question: "Is there a showroom?" })] },
    { content: "Our team will tell you" },
  );
  const result = await runAgent({ ...base, client, tools: { ...tools, tellTeam: async (q) => { asked.push(q); } } });
  assert.deepEqual([asked, result.text, result.handover], [["Is there a showroom?"], "Our team will tell you", undefined]);
});

test("the handover is written in the customer's letters", async () => {
  const { deps, log } = setup({ unanswered: async () => [{ id: "m1", text: "manush din", attachments: [] }], think: async () => ({ text: "", cards: [], handover: "x" }) });
  await answerConversation(job, deps);
  assert.deepEqual(log.texts, [HANDOVER_TEXT_LATIN]);
});

test("a model that never stops calling tools ends in a handover", async () => {
  const loop = Array.from({ length: 10 }, () => ({ content: null, tool_calls: [callOf("search_products", { query: "x" })] }));
  const { client, seen } = clientOf(...loop);
  assert.ok((await runAgent({ ...base, client })).handover);
  assert.equal(seen.length, 6);
});

test("only the customer's own order number counts as theirs", () => {
  const own = ["BB-000123"];
  assert.deepEqual(strangeCodes("Apnar order number BB-000123, total 2,680 taka", own), []);
  assert.deepEqual(strangeCodes("Order BB-000124 ar BB-P0002", own), ["BB-000124", "BB-P0002"]);
  assert.deepEqual(strangeCodes("Call 01712345678, bongoboti.com/products/saree-bb-p0002", own), []);
});

test("a reply with somebody else's order number is written again", async () => {
  const { client, seen } = clientOf({ content: "Apnar order BB-000999" }, { content: "Apnar kono order ekhono nei" });
  assert.equal((await runAgent({ ...base, client })).text, "Apnar kono order ekhono nei");
  assert.match(seen[1].messages[seen[1].messages.length - 1].content, /BB-000999 is not an order number of this customer/);
});

test("a code that stays is taken out, the customer's own number is not", async () => {
  const text = "Mint Green Saree (BB-P0002), order BB-000123";
  const { client } = clientOf({ content: text }, { content: text });
  assert.equal((await runAgent({ ...base, client })).text, "Mint Green Saree , order BB-000123".replace(" ,", ","));
});

test("the number of the order that was just confirmed may be told", async () => {
  const { client } = clientOf({ content: null, tool_calls: [callOf("confirm_order", {})] }, { content: "Order number BB-000200" });
  const confirm = async () => ({ content: "Confirmed.", orderNumber: "BB-000200" });
  assert.equal((await runAgent({ ...base, client, tools: { ...tools, confirm } })).text, "Order number BB-000200");
});
