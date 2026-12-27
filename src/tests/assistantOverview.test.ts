import assert from "assert";
import { loadShopOverview } from "../assistant/overview";
import { permissionsForRole } from "../assistant/permissions";

/** Run: npx ts-node src/tests/assistantOverview.test.ts */
const answers: Record<string, any> = {
  "/dashboard/overview": {
    data: {
      today: { orderCount: 2, totalAmount: 500 },
      thisWeek: { orderCount: 3, totalAmount: 900 },
      thisMonth: { orderCount: 9, totalAmount: 4000 },
    },
  },
  "/orders/status-wise-summary": { data: [{ status: "Delivered", count: 4, amount: 100 }] },
  "/products/get-all": { totalCount: 7 },
  "/review/get-all": { totalCount: 1 },
};

const client = (broken: string[] = []) => {
  const asked: string[] = [];
  return {
    asked,
    get: async (path: string): Promise<any> => {
      asked.push(path);
      if (broken.includes(path)) throw new Error("down");
      return answers[path];
    },
  };
};

const run = async () => {
  const all = await loadShopOverview(client(), permissionsForRole("super-admin")!);
  assert.deepStrictEqual(all, {
    overview: {
      sales: { today: { orders: 2, amount: 500 }, week: { orders: 3, amount: 900 }, month: { orders: 9, amount: 4000 } },
      pendingOrders: { count: 0, amount: 0 },
      products: { total: 7, low: 7, out: 7 },
      reviewsWaiting: 1,
    },
    incomplete: false,
  });

  // A manager has no reports: sales are neither asked for nor returned.
  const api = client();
  const manager = await loadShopOverview(api, permissionsForRole("manager")!);
  assert.deepStrictEqual(Object.keys(manager.overview).sort(), ["pendingOrders", "products"]);
  assert.ok(!api.asked.includes("/dashboard/overview"));

  // One failed part does not take the others down, and is not shown as 0.
  const partial = await loadShopOverview(client(["/products/get-all"]), permissionsForRole("admin")!);
  assert.strictEqual(partial.incomplete, true);
  assert.strictEqual(partial.overview.products, undefined);
  assert.ok(partial.overview.sales);

  console.log("assistantOverview: all passed");
};

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
