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

test("the saved account is used before the server's own", async () => {
  stored({ encryptedApiKey: encryptSecret("panel-key-9876"), encryptedApiSecret: encryptSecret("panel-secret"), keyEnding: "9876", senderId: "Panel" });
  assert.deepEqual(await loadSmsAccount(), { apiKey: "panel-key-9876", apiSecret: "panel-secret", senderId: "Panel" });
  const view = await smsSettings();
  assert.equal(view.source, "panel");
  assert.doesNotMatch(JSON.stringify(view), /panel-key|panel-secret|encrypted/);
});

test("with nothing saved the server's account still sends", async () => {
  stored(null);
  assert.equal((await loadSmsAccount())?.senderId, "EnvShop");
  assert.equal((await smsSettings()).source, "env");
});

test("a first save needs everything; later the key and secret may stay", () => {
  assert.ok("problem" in readSmsPatch({ senderId: "Shop" }, false));
  assert.ok("problem" in readSmsPatch({ senderId: "", apiKey: "abcdef", apiSecret: "abcdef" }, false));
  assert.ok("problem" in readSmsPatch({ senderId: "Shop", apiKey: "abcdef" }, true));
  assert.deepEqual(readSmsPatch({ senderId: " Shop ", apiKey: "", apiSecret: "" }, true), { patch: { senderId: "Shop" } });
});

test("the key and secret are stored encrypted", async () => {
  const update = mock.method(SmsSettings, "updateOne", async () => ({}) as any);
  await saveSmsSettings({ apiKey: "plain-key-5555", apiSecret: "plain-secret", senderId: "Shop" }, "1");
  const sent = JSON.stringify(update.mock.calls[0].arguments);
  assert.doesNotMatch(sent, /plain-key|plain-secret/);
  assert.match(sent, /"keyEnding":"5555"/);
});
