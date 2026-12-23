/**
 * Which tools each admin role gets. It follows the sidebar
 * (bongoboti-admin/src/Components/DashboardMenu/menu.ts): the agent can do for
 * someone only what that person can open in the panel.
 *
 * Roles that are not listed (collaborator) cannot use the assistant.
 */
const CATALOG = [
  "products.view",
  "products.create",
  "products.update",
  "products.delete",
  "catalog.view",
  "catalog.manage",
  "reviews.manage",
];
const ORDERS = ["orders.view", "orders.update"];

const ROLE_PERMISSIONS: Record<string, string[]> = {
  admin: [
    ...CATALOG,
    ...ORDERS,
    "customers.view",
    "reports.view",
    "dashboard.view",
    "marketing.banners",
    "marketing.coupons",
    "settings.view",
  ],
  biller: [...ORDERS, "products.view", "customers.view", "reports.view"],
  manager: [...ORDERS, "products.view"],
  "content-manager": CATALOG,
};

export interface AssistantPermissions {
  permissions: string[];
  fullAccess: boolean;
}

/** The role's permissions, or null when it may not use the assistant. */
export const permissionsForRole = (role: unknown): AssistantPermissions | null => {
  if (role === "super-admin") return { permissions: [], fullAccess: true };
  const permissions = ROLE_PERMISSIONS[String(role)];
  return permissions ? { permissions, fullAccess: false } : null;
};
