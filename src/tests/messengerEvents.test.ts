import { test } from "node:test";
import assert from "node:assert/strict";
import { canReply, canStaffReply, readEvents, readReactions, readReads } from "../messenger/events";
import { wantsAnswer } from "../messenger/store";

const page = (...messaging: any[]) => ({ object: "page", entry: [{ id: "P", messaging }] });
const from = (extra: object, timestamp = 1000) => ({ sender: { id: "C" }, recipient: { id: "P" }, timestamp, ...extra });
const echo = (message: object) => ({ sender: { id: "P" }, recipient: { id: "C" }, timestamp: 1000, message: { is_echo: true, ...message } });

test("a customer message is read", () => {
  assert.deepEqual(readEvents(page(from({ message: { mid: "m1", text: "hi" } }))), [
    { kind: "customer", pageId: "P", psid: "C", mid: "m1", text: "hi", attachments: [], sentAt: new Date(1000) },
  ]);
});

test("staff replies from Meta's inbox are read, our own echoes are not", () => {
  const events = readEvents(page(echo({ mid: "e1", text: "staff" }), echo({ mid: "e2", text: "ai", metadata: "bongoboti" })));
  assert.equal(events.length, 1);
  assert.deepEqual([events[0].kind, events[0].psid, events[0].pageId, events[0].text], ["page", "C", "P", "staff"]);
});

test("a button press becomes its title", () => {
  const [event] = readEvents(page(from({ postback: { mid: "b1", title: "Get started", payload: "X" } })));
  assert.deepEqual([event.kind, event.mid, event.text], ["customer", "b1", "Get started"]);
});

test("the order button names the product, and a reply says what it answers", () => {
  const [order] = readEvents(page(from({ postback: { mid: "b2", title: "Order this", payload: "order:BB7 Green one" } })));
  assert.equal(order.text, "Order this: BB7 Green one");
  const [reply] = readEvents(page(from({ message: { mid: "m9", text: "eita", reply_to: { mid: "m3" } } })));
  assert.equal(reply.replyToMid, "m3");
});

test("every entry is read, oldest first", () => {
  const body = { object: "page", entry: [
    { messaging: [from({ message: { mid: "late", text: "2" } }, 2000)] },
    { messaging: [from({ message: { mid: "early", text: "1" } }, 1000)] },
  ] };
  assert.deepEqual(readEvents(body).map((e) => e.mid), ["early", "late"]);
});

test("stickers are told apart from photos", () => {
  const [event] = readEvents(page(from({ message: { mid: "s", attachments: [
    { type: "image", payload: { url: "u1", sticker_id: 5 } }, { type: "image", payload: { url: "u2" } },
  ] } })));
  assert.deepEqual(event.attachments, [{ type: "sticker", url: "u1" }, { type: "image", url: "u2" }]);
});

test("receipts, reactions, other objects and rubbish are ignored", () => {
  assert.deepEqual(readEvents(page(from({ delivery: {} }), from({ read: {} }), from({ reaction: {} }))), []);
  assert.deepEqual(readEvents({ ...page(from({ message: { mid: "m", text: "x" } })), object: "instagram" }), []);
  for (const bad of [{}, null, undefined, "x", { object: "page", entry: 5 }, page(null, from({ message: { text: "no mid" } }))]) {
    assert.deepEqual(readEvents(bad), []);
  }
});

test("a reaction is read, with its message, and so is taking it off", () => {
  const react = (reaction: object) => readReactions(page(from({ reaction: { mid: "m3", ...reaction } })))[0];
  assert.deepEqual(react({ action: "react", reaction: "love", emoji: "❤️" }), { pageId: "P", psid: "C", mid: "m3", emoji: "❤️", sentAt: new Date(1000) });
  assert.equal(react({ action: "react", reaction: "dislike" }).emoji, "👎");
  assert.equal(react({ action: "unreact", reaction: "love", emoji: "❤️" }).emoji, "");
  assert.deepEqual(readReactions(page(from({ message: { mid: "m", text: "x" } }), from({ reaction: {} }), null)), []);
});

test("opening the chat is read as seen, nothing else is", () => {
  assert.deepEqual(readReads(page(from({ read: { watermark: 900 } }))), [{ pageId: "P", psid: "C", sentAt: new Date(1000) }]);
  assert.deepEqual(readReads(page(from({ delivery: { watermark: 900 } }), from({ message: { mid: "m", text: "x" } }), null)), []);
});

test("only a reaction that says something is answered", () => {
  const ours = { from: "ai", text: "Dhonnobad", products: [], attachments: [] };
  assert.equal(wantsAnswer("❤️", ours, true), false);
  assert.equal(wantsAnswer("❤️", { ...ours, products: [{}] }, false), true);
  assert.equal(wantsAnswer("👍", { ...ours, text: "Order korben?" }, true), true);
  assert.equal(wantsAnswer("👍", { ...ours, text: "Order korben?" }, false), false);
  assert.equal(wantsAnswer("😠", ours, false), true);
  assert.equal(wantsAnswer("❤️", { ...ours, from: "customer", attachments: [{}] }, true), false);
  assert.equal(wantsAnswer("", { ...ours, products: [{}] }, true), false);
});

test("replies are possible for 24 hours", () => {
  const now = new Date("2026-12-26T12:00:00Z");
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
  assert.equal(canReply(ago(23 * 60 + 59), now), true);
  assert.equal(canReply(ago(24 * 60 + 1), now), false);
  assert.equal(canReply(undefined, now), false);
  assert.equal(canStaffReply(ago(7 * 24 * 60 - 1), now), true);
  assert.equal(canStaffReply(ago(7 * 24 * 60 + 1), now), false);
  assert.equal(canStaffReply(undefined, now), false);
});

test("a shared link is text for the AI, not a file for a person", () => {
  const link = { type: "fallback", title: "A product", url: "https://bongoboti.com/product/x" };
  const read = (message: object) => readEvents(page(from({ message: { mid: "l", ...message } })))[0];
  assert.deepEqual([read({ attachments: [link] }).text, read({ attachments: [link] }).attachments], [link.url, []]);
  assert.equal(read({ text: `price? ${link.url}`, attachments: [link] }).text, `price? ${link.url}`);
  assert.equal(read({ text: "price?", attachments: [link] }).text, `price?\n${link.url}`);
  // Nothing to read in it: a person looks.
  assert.equal(read({ attachments: [{ type: "fallback" }] }).attachments.length, 1);
});

test("only a person's late message carries Meta's Human Agent tag", async () => {
  const { default: axios } = await import("axios");
  const { sendText } = await import("../messenger/metaApi");
  const bodies: any[] = [];
  const adapter = axios.defaults.adapter;
  axios.defaults.adapter = async (config: any) => {
    bodies.push(JSON.parse(config.data));
    return { data: { message_id: "m" }, status: 200, statusText: "", headers: {}, config };
  };
  try {
    const access = { pageId: "1", pageToken: "test", appSecret: "test" } as any;
    await sendText(access, "2", "hi");
    await sendText(access, "2", "hi", true);
  } finally {
    axios.defaults.adapter = adapter;
  }
  assert.deepEqual(bodies.map((b) => [b.messaging_type, b.tag]), [["RESPONSE", undefined], ["MESSAGE_TAG", "HUMAN_AGENT"]]);
});
