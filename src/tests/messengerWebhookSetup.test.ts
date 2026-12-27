import { afterEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import axios from "axios";
import { registerWebhook, testConnection } from "../messenger/metaApi";

const access = { appId: "42", appSecret: "app-secret", pageId: "777", pageToken: "page-token" };
const scopes = ["pages_messaging", "pages_manage_metadata", "pages_show_list"];

/** Meta says this about the token, and refuses to show the Page itself. */
const metaSays = (token: object) => {
  const calls: any[] = [];
  mock.method(axios, "request", async (request: any) => {
    calls.push(request);
    if (/\/debug_token$/.test(request.url)) return { data: { data: token } };
    if (/\/subscriptions$/.test(request.url)) return { data: { success: true } };
    throw { response: { status: 400, data: { error: { code: 100, message: "requires pages_read_engagement" } } } };
  });
  return calls;
};
afterEach(() => mock.restoreAll());

test("a Page token without pages_read_engagement still connects", async () => {
  const calls = metaSays({ is_valid: true, profile_id: "777", scopes });
  assert.deepEqual(await testConnection(access), { pageName: "", maySubscribe: true });
  assert.equal(calls[0].headers.Authorization, "Bearer 42|app-secret");
  assert.deepEqual(calls[0].params, { input_token: "page-token" });
});

test("a token of another Page, an expired one and one without permissions are refused", async () => {
  metaSays({ is_valid: true, profile_id: "888", scopes });
  await assert.rejects(testConnection(access), /another Page/);
  mock.restoreAll();
  metaSays({ is_valid: false, error: { message: "Session has expired" }, scopes });
  await assert.rejects(testConnection(access), /Session has expired/);
  mock.restoreAll();
  metaSays({ is_valid: true, profile_id: "777", scopes: ["pages_manage_metadata"] });
  await assert.rejects(testConnection(access), /pages_messaging/);
});

test("a dashboard token connects, and leaves the subscription to the dashboard", async () => {
  metaSays({ is_valid: true, profile_id: "777", scopes: ["pages_messaging", "pages_show_list"] });
  assert.equal((await testConnection(access)).maySubscribe, false);
});

test("the webhook is given to the app with the app's credentials", async () => {
  const calls = metaSays({});
  await registerWebhook("42", "app-secret", "verify");
  assert.match(calls[0].url, /\/42\/subscriptions$/);
  assert.equal(calls[0].headers.Authorization, "Bearer 42|app-secret");
  assert.deepEqual(calls[0].data, {
    object: "page",
    callback_url: "https://api.bongoboti.com/v1/messenger/webhook",
    verify_token: "verify",
    fields: "messages,messaging_postbacks,message_echoes,message_reactions,message_reads",
  });
});
