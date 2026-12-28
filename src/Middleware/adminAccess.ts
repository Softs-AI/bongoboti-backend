/**
 * Which admin roles may call each admin route. It follows what the panel shows
 * a role (bongoboti-admin/src/Components/DashboardMenu/menu.ts) and what the
 * assistant does for it (assistant/permissions.ts); keep the three in step.
 *
 * `AdminVerify` checks this for every route it guards. A super admin may call
 * everything. A route with no rule here is for super admins only, so a new
 * route stays closed until it is added.
 */
export const ADMIN_ROLES = [
  "super-admin",
  "admin",
  "manager",
  "content-manager",
  "biller",
  "collaborator",
] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

const ADMIN: AdminRole[] = ["admin"];
const ORDERS: AdminRole[] = ["admin", "manager", "biller"];
const CUSTOMERS: AdminRole[] = ["admin", "biller"];
const CATALOG: AdminRole[] = ["admin", "content-manager"];
const CONTENT: AdminRole[] = ["admin", "manager", "content-manager"];
const AFFILIATES: AdminRole[] = ["admin", "collaborator"];
const STAFF: AdminRole[] = ["admin", "manager", "content-manager", "biller"];
const EVERYONE: AdminRole[] = [...STAFF, "collaborator"];
const NOBODY: AdminRole[] = [];

/** Method ("*" for any), route pattern below /v1/admin, roles. First match wins. */
const RULES: [method: string, path: RegExp, roles: AdminRole[]][] = [
  // Everyone: their own account, session, device and the menu counts.
  ["GET", /^\/admin\/get-details$/, EVERYONE],
  ["GET", /^\/admin\/get-all$/, ADMIN],
  ["*", /^\/sessions\/(me|logout|:sessionid)$/, EVERYONE],
  ["POST", /^\/fcm\/register-device$/, EVERYONE],
  ["GET", /^\/fcm\/send-message-to-all$/, NOBODY],
  ["GET", /^\/dashboard\/counts$/, EVERYONE],
  // A profile picture too, so the controller limits what each role may delete.
  ["POST", /^\/aws\/(upload-one|upload-others|delete)$/, EVERYONE],
  ["POST", /^\/aws\/upload-video$/, ADMIN],
  ["GET", /^\/aws\//, CATALOG],

  // Sales
  ["GET", /^\/orders\/send-message$/, NOBODY],
  ["*", /^\/orders\//, ORDERS],
  ["*", /^\/incomplete-orders\//, ORDERS],
  ["*", /^\/advance-payments\//, ORDERS],
  ["GET", /^\/payments\//, ADMIN],
  ["*", /^\/unsuccess\//, CUSTOMERS],
  ["*", /^\/calls\//, ORDERS],
  // The fraud check page is open to content managers as well.
  ["GET", /^\/pathao\/gettokens$/, STAFF],
  ["POST", /^\/pathao\/(fraud-check|all-courier-check)$/, STAFF],
  ["*", /^\/pathao\//, ORDERS],
  ["GET", /^\/couriers\/get-all$/, STAFF],
  ["*", /^\/couriers\/(add-new|update|delete)(\/|$)/, ADMIN],
  ["*", /^\/couriers\//, ORDERS],
  ["POST", /^\/sms\/send-single-message$/, ORDERS],
  ["GET", /^\/sms\//, CUSTOMERS],
  ["POST", /^\/sms\//, ADMIN],

  // Reports: the assistant reads the last two for a biller as well.
  ["GET", /^\/dashboard\/(sales-insights|orders-summery)$/, ADMIN],
  ["GET", /^\/dashboard\//, CUSTOMERS],

  // Catalog
  ["GET", /^\/products\//, STAFF],
  ["*", /^\/products\//, CATALOG],
  ["GET", /^\/product-types\//, STAFF],
  ["*", /^\/(product-types|brands|sub-categories|attributes|review)(\/|$)/, CATALOG],
  // Managers keep the blog categories; the route limits them to those.
  ["*", /^\/categories\//, CONTENT],
  ["POST", /^\/ai\/chat$/, CATALOG],
  ["*", /^\/landing-products\//, ADMIN],

  // Marketing and storefront
  ["*", /^\/coupons\//, AFFILIATES],
  ["*", /^\/affiliate\/(get-all-users|user)(\/|$)/, ADMIN],
  ["*", /^\/affiliate\//, AFFILIATES],
  ["*", /^\/automations(\/|$)/, ADMIN],
  ["*", /^\/blogs\//, CONTENT],
  ["*", /^\/(banners|homepage|special-offer|reels|shop-location|content)\//, ADMIN],

  // Customers
  ["GET", /^\/users\/(get-all|stats|single-user\/:userid|single-user-orders\/:userid)$/, CUSTOMERS],
  // Points are money, so staff see the wallet but do not change it.
  ["POST", /^\/users\/wallet\//, ADMIN],
  ["*", /^\/users\//, ORDERS],
  ["*", /^\/messenger\/(report|knowledge)(\/|$)/, ADMIN],
  ["*", /^\/messenger\//, ORDERS],
  ["GET", /^\/(search-queries|bongobotika-chats)\//, CONTENT],

  // Administration
  ["*", /^\/(notifications|history|system)(\/|$)/, ADMIN],
  ["GET", /^\/settings\/get-all$/, ADMIN],
  // The products page exports the catalogue file.
  ["GET", /^\/meta-catalog\/export$/, CATALOG],
  ["*", /^\/(settings|meta-catalog)(\/|$)/, NOBODY],
  ["*", /^\/admin\/users\//, NOBODY],
  ["*", /^\/assistant\//, STAFF],
];

/** The rule for a route, or undefined when none was written for it. */
export const findRule = (method: string, routePath: string) => {
  const path = routePath.toLowerCase();
  return RULES.find(([verb, pattern]) => (verb === "*" || verb === method) && pattern.test(path));
};

export const canCallAdminRoute = (role: unknown, method: string, routePath: string) =>
  role === "super-admin" ||
  !!findRule(method, routePath)?.[2].includes(role as AdminRole);

/**
 * The matched route as it is declared, e.g. "/orders/update/:orderId". Taken
 * from the router, not the address, so an odd spelling of the URL cannot pick
 * another rule.
 */
export const adminRoutePath = (req: any) =>
  `${String(req.baseUrl).replace(/^\/v1\/admin/i, "")}${req.route?.path ?? req.path}`;
