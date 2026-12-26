import { test, mock } from "node:test";
import assert from "node:assert/strict";
import axios from "axios";
import { registerWebhook } from "../messenger/metaApi";

test("the webhook is given to the token's own app, with the app's credentials", async () => {
  const calls: any[] = [];
  mock.method(axios, "request", async (request: any) => {
    calls.push(request);
    return { data: request.method === "get" ? { id: "42" } : { success: true } };
  });
  await registerWebhook("page-token", "app-secret", "verify");
  assert.match(calls[0].url, /\/app$/);
  assert.equal(calls[0].headers.Authorization, "Bearer page-token");
  assert.match(calls[1].url, /\/42\/subscriptions$/);
  assert.equal(calls[1].headers.Authorization, "Bearer 42|app-secret");
  assert.deepEqual(calls[1].data, {
    object: "page",
    callback_url: "https://api.bongoboti.com/v1/messenger/webhook",
    verify_token: "verify",
    fields: "messages,messaging_postbacks,message_echoes",
  });
});
