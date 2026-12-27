import type { AssistantPermissions } from "./permissions";
import type { AdminApiClient } from "./types";

/**
 * The shop at a glance, for an empty chat. It comes from the same admin routes
 * the tools use, with the caller's own token, and never goes to the AI. A part
 * the role may not see, or that failed to load, is left out.
 */
export interface ShopOverview {
  sales?: Record<"today" | "week" | "month", { orders: number; amount: number }>;
  pendingOrders?: { count: number; amount: number };
  products?: { total: number; low: number; out: number };
  reviewsWaiting?: number;
}

/** NaN for anything that is not a figure, so a broken answer is not shown as 0. */
const figure = (value: unknown): number =>
  typeof value === "number" || (typeof value === "string" && value.trim()) ? Number(value) : NaN;

const must = (value: unknown): number => {
  const n = figure(value);
  if (!Number.isFinite(n)) throw new Error("Unexpected figure");
  return n;
};

export const loadShopOverview = async (
  api: Pick<AdminApiClient, "get">,
  perms: AssistantPermissions,
): Promise<{ overview: ShopOverview; incomplete: boolean }> => {
  const can = (permission: string) => perms.fullAccess || perms.permissions.includes(permission);
  let incomplete = false;
  const part = async <T>(permission: string, load: () => Promise<T>): Promise<T | undefined> => {
    if (!can(permission)) return undefined;
    try {
      return await load();
    } catch {
      incomplete = true;
      return undefined;
    }
  };

  const countProducts = async (stock?: string) =>
    must((await api.get("/products/get-all", { page: 1, size: 1, stock }))?.totalCount);

  const [sales, pendingOrders, products, reviewsWaiting] = await Promise.all([
    part("reports.view", async () => {
      const data = (await api.get("/dashboard/overview"))?.data;
      const period = (key: string) => ({
        orders: must(data?.[key]?.orderCount),
        amount: must(data?.[key]?.totalAmount),
      });
      return { today: period("today"), week: period("thisWeek"), month: period("thisMonth") };
    }),
    part("orders.view", async () => {
      const rows = (await api.get("/orders/status-wise-summary"))?.data;
      if (!Array.isArray(rows)) throw new Error("Unexpected summary");
      // No row for a status means no order has it.
      const row = rows.find((r) => r?.status === "Pending");
      return row ? { count: must(row.count), amount: must(row.amount) } : { count: 0, amount: 0 };
    }),
    part("products.view", async () => {
      const [total, low, out] = await Promise.all([
        countProducts(),
        countProducts("RUNNING LOW"),
        countProducts("OUT OF STOCK"),
      ]);
      return { total, low, out };
    }),
    part("reviews.manage", async () =>
      must((await api.get("/review/get-all", { page: 1, size: 1, isApproved: false }))?.totalCount),
    ),
  ]);

  return {
    overview: {
      ...(sales ? { sales } : {}),
      ...(pendingOrders ? { pendingOrders } : {}),
      ...(products ? { products } : {}),
      ...(reviewsWaiting !== undefined ? { reviewsWaiting } : {}),
    },
    incomplete,
  };
};
