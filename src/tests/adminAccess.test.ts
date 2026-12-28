import { afterEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import { ADMIN_ROLES, canCallAdminRoute, findRule } from "../Middleware/adminAccess";
import AdminVerify from "../Middleware/adminVerify";
import PosWebhookVerify from "../Middleware/posWebhookVerify";
import Users from "../Models/UserModels";

const routesDir = path.join(__dirname, "../AdminRoutes");

/** Every route in AdminRoutes, read from the files so no database or queue starts. */
const declaredRoutes = () => {
  const index = fs.readFileSync(path.join(routesDir, "index.ts"), "utf8");
  return [...index.matchAll(/router\.use\("(\/[^"]+)", (\w+)\)/g)].flatMap(([, base, name]) => {
    const file = index.match(new RegExp(`import ${name} from "\\./(\\w+)"`))![1];
    const source = fs.readFileSync(path.join(routesDir, `${file}.ts`), "utf8");
    return [...source.matchAll(/router\.(get|post|put|patch|delete)\(\s*"([^"]+)",([\s\S]*?)\);/g)].map(
      ([, method, route, handlers]) => ({ method: method.toUpperCase(), route: `${base}${route}`, handlers }),
    );
  });
};

/** Open on purpose: sign-in, webhooks and lists the storefront shows as well. */
const PUBLIC = [
  "POST /admin/verify-admin",
  "POST /admin/forgot-password/send-otp",
  "POST /admin/forgot-password/reset",
  "POST /courier-webhooks/redx/:courierId",
  "POST /courier-webhooks/carrybee/:courierId",
  "POST /orders/sync-status-with-pos",
  "GET /brands/get-all",
  "GET /categories/get-all",
  "GET /sub-categories/get-all",
  "GET /attributes/",
];

test("every admin route is guarded and has a role rule", () => {
  const routes = declaredRoutes();
  assert.ok(routes.length > 150, `only ${routes.length} routes found`);
  const open = routes.filter(({ handlers }) => !/AdminVerify|\b(admin|staff|one|knowledge),/.test(handlers));
  assert.deepEqual(open.map((r) => `${r.method} ${r.route}`).sort(), [...PUBLIC].sort());
  const noRule = routes.filter(
    (r) => !open.includes(r) && !/SuperAdminVerify/.test(r.handlers) && !findRule(r.method, r.route),
  );
  assert.deepEqual(noRule.map((r) => `${r.method} ${r.route}`), []);
});

const allowed = (method: string, route: string) =>
  ADMIN_ROLES.filter((role) => canCallAdminRoute(role, method, route)).join(" ");

test("each role gets what its part of the panel needs", () => {
  const cases: [string, string, string][] = [
    ["GET", "/admin/get-details", "super-admin admin manager content-manager biller collaborator"],
    ["DELETE", "/sessions/:sessionId", "super-admin admin manager content-manager biller collaborator"],
    ["PATCH", "/orders/update/:orderId", "super-admin admin manager biller"],
    ["GET", "/orders/send-message", "super-admin"],
    ["GET", "/products/get-all", "super-admin admin manager content-manager biller"],
    ["DELETE", "/products/delete/:productId", "super-admin admin content-manager"],
    ["GET", "/couriers/get-all", "super-admin admin manager content-manager biller"],
    ["PATCH", "/couriers/update/:courierId", "super-admin admin"],
    ["GET", "/pathao/getTokens", "super-admin admin manager content-manager biller"],
    ["GET", "/users/single-user-orders/:userId", "super-admin admin biller"],
    ["GET", "/users/customer-profile/:userId", "super-admin admin manager biller"],
    ["GET", "/users/wallet/:userId", "super-admin admin manager biller"],
    ["POST", "/users/wallet/:userId/adjust", "super-admin admin"],
    ["GET", "/coupons/get-all", "super-admin admin collaborator"],
    ["GET", "/affiliate/user/:id", "super-admin admin"],
    ["GET", "/dashboard/sales-insights", "super-admin admin"],
    ["GET", "/dashboard/orders-comparison", "super-admin admin biller"],
    ["GET", "/dashboard/counts", "super-admin admin manager content-manager biller collaborator"],
    ["POST", "/blogs/add-new", "super-admin admin manager content-manager"],
    ["PUT", "/settings/update", "super-admin"],
    ["GET", "/meta-catalog/export", "super-admin admin content-manager"],
    ["POST", "/meta-catalog/sync", "super-admin"],
    ["GET", "/history/get-all", "super-admin admin"],
    ["POST", "/content/update-:page", "super-admin admin"],
    ["GET", "/a-new-route", "super-admin"],
  ];
  for (const [method, route, roles] of cases) assert.equal(allowed(method, route), roles, `${method} ${route}`);
  assert.equal(canCallAdminRoute("user", "GET", "/admin/get-details"), false);
  assert.equal(canCallAdminRoute(undefined, "GET", "/admin/get-details"), false);
});

afterEach(() => mock.restoreAll());

test("AdminVerify applies the rule of the matched route, however the address is spelled", async () => {
  let role = "biller";
  mock.method(Users, "findOne", async () => ({ role }));
  const app = express();
  app.use(express.json(), (req, _res, next) => ((req.body = { ...req.body, tokenPayload: { _id: "1" } }), next()));
  const orders = express.Router().get("/get-all", AdminVerify, (_req, res) => res.json({}));
  const settings = express.Router().put("/update", AdminVerify, (_req, res) => res.json({}));
  app.use("/v1/admin", express.Router().use("/orders", orders).use("/settings", settings));
  const server = app.listen(0);
  try {
    const { port } = server.address() as any;
    const status = async (method: string, url: string) =>
      (await fetch(`http://127.0.0.1:${port}/v1/admin${url}`, { method })).status;
    assert.equal(await status("GET", "/orders/get-all"), 200);
    assert.equal(await status("GET", "/ORDERS/Get-All/?x=/admin/get-details"), 200);
    assert.equal(await status("PUT", "/settings/update"), 403);
    assert.equal(await status("PUT", "/Settings/UPDATE/"), 403);
    role = "collaborator";
    assert.equal(await status("GET", "/orders/get-all"), 403);
    role = "super-admin";
    assert.equal(await status("PUT", "/settings/update"), 200);
  } finally {
    server.close();
  }
});

test("the POS webhook needs its secret once one is set", () => {
  const before = process.env.POS_WEBHOOK_SECRET;
  mock.method(console, "warn", () => {});
  const call = (token?: string, header?: string) => {
    let result: unknown;
    const res: any = { status: (code: number) => ((result = code), res), json: () => res };
    PosWebhookVerify({ query: { token }, get: () => header } as any, res, () => (result = "next"));
    return result;
  };
  try {
    delete process.env.POS_WEBHOOK_SECRET;
    assert.equal(call(), "next");
    process.env.POS_WEBHOOK_SECRET = "pos-secret";
    assert.deepEqual([call(), call("wrong"), call("pos-secret"), call(undefined, "pos-secret")], [401, 401, "next", "next"]);
  } finally {
    if (before === undefined) delete process.env.POS_WEBHOOK_SECRET;
    else process.env.POS_WEBHOOK_SECRET = before;
  }
});
