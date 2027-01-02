import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, afterEach, before, mock, test } from "node:test";

process.env.JWT_SECRET_KEY ||= "test-secret";

import SmsHistory from "../AdminModels/SmsModel";
import SmsSettings from "../AdminModels/SmsSettingsModel";
import { describeSmsFailure, SendMessageToSingleNumber, smsBalance } from "../Utils/SendMessage";
import { SMS_PROVIDERS, smsProvider } from "../Utils/smsProviders";
import { readSmsPatch } from "../Utils/smsSettings";

/** Stands in for every gateway: keeps what it was asked and gives the next reply. */
let server: Server;
let asked: { method?: string; path: string; query: Record<string, string>; type?: string; auth?: string; body: string } | undefined;
let next: { status: number; body: string } = { status: 200, body: "" };

before(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (part) => (body += part));
    req.on("end", () => {
      const url = new URL(req.url!, "http://x");
      asked = { method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), type: req.headers["content-type"], auth: req.headers.authorization, body };
      res.writeHead(next.status, next.status === 302 ? { location: "/else" } : {}).end(next.body);
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
});
after(() => server.close());
afterEach(() => mock.restoreAll());

const VALUES: Record<string, Record<string, string>> = {
  reve: { apiKey: "secret-key-1", apiSecret: "secret-pass-1", senderId: "Shop" },
  elitbuzz: { apiKey: "secret-key-1", senderId: "Shop", baseUrl: "https://msg.elitbuzz-bd.com" },
  bulksmsbd: { apiKey: "secret-key-1", senderId: "Shop" },
  alpha: { apiKey: "secret-key-1" },
  mimsms: { apiKey: "secret-key-1", senderId: "Shop", userName: "me@example.test" },
  ssl: { apiKey: "secret-key-1", senderId: "Shop" },
  greenweb: { apiKey: "secret-key-1" },
  smsbangladesh: { userName: "shop", password: "secret-pass-1", senderId: "Shop" },
  custom: { url: "https://sms.example.com/send", method: "get", phoneFormat: "880", params: "to={phone}\ntext={message}\nk={key}", apiKey: "secret-key-1", successText: "queued" },
};

/** Chooses a gateway, and sends its requests to the stand-in. */
const use = (id: string, values: object = {}) => {
  const read = readSmsPatch({ provider: id, values: { ...VALUES[id], ...values } });
  assert.ok("patch" in read, "problem" in read ? read.problem : "");
  mock.method(SmsSettings, "findOne", () => ({ lean: async () => ({ provider: id, accounts: { [id]: read.patch.account } }) }) as any);
  const provider = smsProvider(id)!;
  const here = (url: string) => url.replace(/^https?:\/\/[^/]+/, `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  const { send, balance } = provider;
  mock.method(provider, "send", (...args: Parameters<typeof send>) => {
    const request = send(...args);
    return { ...request, url: here(request.url) };
  });
  if (balance) mock.method(balance, "request", ((original) => (v: any) => ({ ...original(v), url: here(original(v).url) }))(balance.request));
  asked = undefined;
  return mock.method(SmsHistory, "create", async (row: any) => ({ _id: "1", ...row }) as any);
};
const sendSms = (message = "Hello & bye", more = {}) => SendMessageToSingleNumber({ phoneNumber: "01712345678", message, userId: "1", ...more });
const reply = (body: unknown, status = 200) => (next = { status, body: typeof body === "string" ? body : JSON.stringify(body) });
const fields = () => (asked!.type?.includes("json") ? JSON.parse(asked!.body) : asked!.method === "GET" ? asked!.query : Object.fromEntries(new URLSearchParams(asked!.body)));

const CASES: { id: string; sent: unknown; refused: unknown; reason: RegExp; phone: string; text: string; number: string; path: string }[] = [
  { id: "reve", sent: { Status: "0", Text: "ACCEPTD", Message_ID: "7" }, refused: { Status: "109", Text: "Invalid api key/secret key", Message_ID: "" }, reason: /Invalid api key/, phone: "toUser", text: "messageContent", number: "01712345678", path: "/sendtext" },
  { id: "elitbuzz", sent: "SMS SUBMITTED: ID - shop5f1", refused: "1007", reason: /balance is too low.*1007/, phone: "contacts", text: "msg", number: "8801712345678", path: "/smsapi" },
  { id: "bulksmsbd", sent: { response_code: 202, success_message: "SMS Submitted Successfully 1", error_message: "" }, refused: { response_code: 1011, success_message: "", error_message: "user id not found in this secret-key-1 key" }, reason: /user id not found/, phone: "number", text: "message", number: "8801712345678", path: "/api/smsapi" },
  { id: "alpha", sent: { error: 0, msg: "Request successfully submitted", data: { request_id: 5 } }, refused: { error: 405, msg: "Authorization required" }, reason: /Authorization required.*405/, phone: "to", text: "msg", number: "8801712345678", path: "/sendsms" },
  { id: "mimsms", sent: { statusCode: "200", status: "Success", trxnId: "A1", responseResult: "SMS sent" }, refused: { statusCode: "401", status: "Unauthorized", trxnId: "LV", responseResult: "Invalid UserName & Password" }, reason: /Invalid UserName/, phone: "MobileNumber", text: "Message", number: "8801712345678", path: "/api/SmsSending/SMS" },
  { id: "ssl", sent: { status: "SUCCESS", status_code: 200, error_message: "", smsinfo: [{ sms_status: "SUCCESS", sms_body: "Hello & bye", reference_id: "r1" }] }, refused: { status: "FAILED", status_code: 4025, error_message: "Invalid MSISDN", smsinfo: [] }, reason: /Invalid MSISDN/, phone: "msisdn", text: "sms", number: "8801712345678", path: "/api/v3/send-sms" },
  { id: "greenweb", sent: [{ to: "01712345678", status: "SENT", statusmsg: "SMS Sent" }], refused: [{ token: "secret-key-1", status: "FAILED", statusmsg: "Invalid Token secret-key-1" }], reason: /Invalid Token/, phone: "to", text: "message", number: "01712345678", path: "/api.php" },
  { id: "smsbangladesh", sent: { success: 1, message: "SMS send successfully.", response_code: 100, campaign_cost: 0.5, delivery_status: [{ MSISDN: "8801712345678", Status: 1, StatusText: "Sent" }] }, refused: { success: 0, message: "Your Balance is not sufficient.", response_code: 106, campaign_cost: 0 }, reason: /not sufficient.*106/, phone: "to", text: "text", number: "8801712345678", path: "/api" },
  { id: "custom", sent: '{"state":"Queued"}', refused: "", reason: /./, phone: "to", text: "text", number: "8801712345678", path: "/send" },
];

test("every gateway has a case here", () => assert.deepEqual(CASES.map((c) => c.id), SMS_PROVIDERS.map((p) => p.id)));

for (const c of CASES) {
  test(`${c.id}: the number and the text arrive, and the reply is understood`, async () => {
    const history = use(c.id);
    reply(c.sent);
    const result = await sendSms();
    assert.equal(asked!.path, c.path);
    assert.equal(fields()[c.phone], c.number);
    assert.equal(fields()[c.text], "Hello & bye");
    assert.equal(result?.outcome, "sent");
    assert.equal(await describeSmsFailure(result), undefined);
    assert.equal(JSON.parse(history.mock.calls[0].arguments[0].status).Status, "0");
    if (c.id === "custom") return;

    reply(c.refused);
    const refused = await sendSms();
    assert.equal(refused?.outcome, "refused");
    assert.match((await describeSmsFailure(refused))!, c.reason);
    // Some gateways repeat the key in what they answer.
    assert.doesNotMatch(JSON.stringify([refused, history.mock.calls.map((call: any) => call.arguments)]), /secret-/);
  });
}

test("a code inside the SMS is not kept through the gateway's reply", async () => {
  const history = use("custom");
  reply({ problem: "bad", echo: "Your code is 445566" });
  await sendSms("Your code is 445566", { historyMessage: "hidden" });
  assert.doesNotMatch(JSON.stringify(history.mock.calls[0].arguments), /445566/);
});

test("only a sure refusal is a refusal: other failures may have gone out", async () => {
  use("bulksmsbd");
  reply("error code: 522", 522);
  assert.equal((await sendSms())?.outcome, "unclear");
  reply("<html>hello</html>");
  assert.equal((await sendSms())?.outcome, "unclear");
  reply("no such page", 404);
  assert.equal((await sendSms())?.outcome, "refused");
  reply("", 302);
  assert.equal((await sendSms())?.outcome, "refused");
  assert.equal(asked!.path, "/api/smsapi");
});

test("a custom gateway: JSON with nesting, headers, and a reply without the agreed text", async () => {
  use("custom", { method: "json", phoneFormat: "+880", params: '{"messages":[{"to":["{phone}"],"body":"{message}"}],"flash":false}', headers: "Authorization: Bearer {key}" });
  reply({ state: "rejected" });
  const result = await sendSms('Say "hi"\nnow');
  assert.deepEqual(JSON.parse(asked!.body), { messages: [{ to: ["+8801712345678"], body: 'Say "hi"\nnow' }], flash: false });
  assert.equal(asked!.auth, "Bearer secret-key-1");
  assert.equal(result?.outcome, "unclear");
  assert.match((await describeSmsFailure(result))!, /rejected/);
});

test("SMS Bangladesh: codes take their own route, and a failed number is not sent", async () => {
  use("smsbangladesh");
  reply({ success: 1, response_code: 100, message: "SMS send successfully.", status: "Delivered" });
  assert.equal((await sendSms("Code 445566", { historyMessage: "hidden" }))?.outcome, "sent");
  assert.equal(asked!.path, "/otp");
  reply({ success: 1, response_code: 100, message: "SMS send successfully.", status: "Failed" });
  assert.equal((await sendSms("Code 445566", { historyMessage: "hidden" }))?.outcome, "refused");
  reply({ success: 1, response_code: 100, message: "SMS send successfully.", delivery_status: [{ Status: 0, StatusText: "Failed" }] });
  assert.equal((await sendSms())?.outcome, "refused");
  reply({ message: "Active Balance Available", response_code: 110, "AVAILABLE BALANCE =": "502.56559" });
  assert.equal(await smsBalance(), 502.56559);
  reply({ message: "Please use valid user credentials.", response_code: 105 });
  assert.equal(await smsBalance(), null);
});

test("balances are read as numbers, and are null when unknown", async () => {
  use("elitbuzz");
  reply("Your Balance is:BDT 1,234.50");
  assert.equal(await smsBalance(), 1234.5);
  assert.equal(asked!.path, "/miscapi/secret-key-1/getBalance");
  mock.restoreAll();
  use("mimsms");
  reply({ statusCode: "401", responseResult: "Invalid 5" });
  assert.equal(await smsBalance(), null);
  mock.restoreAll();
  use("greenweb");
  assert.equal(await smsBalance(), null);
});
