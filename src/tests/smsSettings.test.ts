import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";

process.env.JWT_SECRET_KEY ||= "test-secret";
process.env.SMS_PANEL_API_KEY = "env-key-1234";
process.env.SMS_PANEL_API_SECRET = "env-secret";
process.env.SMS_PANEL_SENDER_ID = "EnvShop";

import SmsSettings from "../AdminModels/SmsSettingsModel";
import { encryptSecret } from "../messenger/secrets";
import { loadSmsAccount, readSmsPatch, saveSmsSettings, smsSettings } from "../Utils/smsSettings";

afterEach(() => mock.restoreAll());
const stored = (doc: unknown) => mock.method(SmsSettings, "findOne", () => ({ lean: async () => doc }) as any);
const patchOf = (body: unknown, saved?: any) => {
  const read = readSmsPatch(body, saved);
  assert.ok("patch" in read, "problem" in read ? read.problem : "");
  return read.patch;
};
const problemOf = (body: unknown, saved?: any) => {
  const read = readSmsPatch(body, saved);
  return "problem" in read ? read.problem : "";
};

const OLD = { encryptedApiKey: encryptSecret("panel-key-9876"), encryptedApiSecret: encryptSecret("panel-secret"), keyEnding: "9876", senderId: "Panel" };

test("an account saved before there was a choice still sends, through REVE", async () => {
  stored(OLD);
  const account = await loadSmsAccount();
  assert.equal(account?.provider.id, "reve");
  assert.deepEqual(account?.values, { apiKey: "panel-key-9876", apiSecret: "panel-secret", senderId: "Panel", balanceAccount: "softs.ai" });
  const view = await smsSettings();
  assert.equal(view.source, "panel");
  assert.doesNotMatch(JSON.stringify(view), /panel-key|panel-secret/);
});

test("with nothing saved the server's account still sends", async () => {
  stored(null);
  assert.equal((await loadSmsAccount())?.values.senderId, "EnvShop");
  assert.equal((await smsSettings()).source, "env");
});

test("the chosen gateway is used, and the others keep their details", async () => {
  const { account } = patchOf({ provider: "bulksmsbd", values: { apiKey: "bulk-key-5555", senderId: "Shop" } });
  stored({ ...OLD, provider: "bulksmsbd", accounts: { bulksmsbd: account } });
  const used = await loadSmsAccount();
  assert.equal(used?.provider.id, "bulksmsbd");
  assert.deepEqual(used?.values, { apiKey: "bulk-key-5555", senderId: "Shop" });
  const view = await smsSettings();
  assert.equal(view.provider, "bulksmsbd");
  assert.deepEqual(view.providers.find((p) => p.id === "reve")?.savedSecrets, { apiKey: "9876", apiSecret: "" });
  assert.doesNotMatch(JSON.stringify(view), /bulk-key|panel-key|panel-secret/);
});

test("a first save needs every required detail; later a secret may stay", () => {
  assert.match(problemOf({ provider: "nobody", values: {} }), /Choose an SMS gateway/);
  assert.match(problemOf({ provider: "elitbuzz", values: { senderId: "Shop", baseUrl: "https://msg.elitbuzz-bd.com" } }), /API key/);
  assert.match(problemOf({ provider: "elitbuzz", values: { apiKey: "abcdefgh", baseUrl: "https://msg.elitbuzz-bd.com" } }), /Sender ID/);
  const first = patchOf({ provider: "bulksmsbd", values: { apiKey: "bulk-key-5555", senderId: "Shop" } });
  const later = patchOf({ provider: "bulksmsbd", values: { apiKey: "", senderId: "New" } }, first.account);
  assert.equal(later.account.secrets.apiKey, first.account.secrets.apiKey);
  assert.deepEqual(later.changed, ["Sender ID"]);
});

test("a gateway address inside the server's own network is refused", () => {
  const at = (baseUrl: string) => problemOf({ provider: "elitbuzz", values: { apiKey: "abcdefgh", senderId: "Shop", baseUrl } });
  for (const bad of ["http://localhost:5000", "http://bongoboti-redis:6379", "http://127.0.0.1", "http://10.0.0.4", "http://169.254.169.254/latest", "http://2130706433", "http://[::1]/", "ftp://sms.example.com", "https://a:b@sms.example.com", "sms.example.com"]) {
    assert.match(at(bad), /public web address/, bad);
  }
  for (const good of ["https://msg.elitbuzz-bd.com", "http://103.4.5.6:8080", "https://880sms.com/"]) assert.equal(at(good), "", good);
});

test("a custom gateway must say where the number and the text go", () => {
  const custom = (values: object) => problemOf({ provider: "custom", values: { url: "https://sms.example.com/send", method: "get", phoneFormat: "880", params: "to={phone}\ntext={message}", ...values } });
  assert.equal(custom({}), "");
  assert.match(custom({ params: "to={phone}" }), /\{message\}/);
  assert.match(custom({ params: "to={phone}\ntext={message}\nk={key}" }), /Enter the API key/);
  assert.match(custom({ method: "json", params: '{"to": "{phone}", ' }), /valid JSON/);
  assert.match(custom({ headers: "Authorization" }), /Name: value/);
  assert.match(custom({ method: "put" }), /Choose/);
});

test("the key is stored encrypted, under its gateway", async () => {
  const update = mock.method(SmsSettings, "updateOne", async () => ({}) as any);
  await saveSmsSettings(patchOf({ provider: "alpha", values: { apiKey: "plain-key-5555" } }), "1");
  const sent = JSON.stringify(update.mock.calls[0].arguments);
  assert.doesNotMatch(sent, /plain-key/);
  assert.match(sent, /"provider":"alpha","accounts\.alpha"/);
  assert.match(sent, /"endings":\{"apiKey":"5555"\}/);
});
