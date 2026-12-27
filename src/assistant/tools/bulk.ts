import { AdminApiError } from "../adminApiClient";
import type { ActionPreview, ToolContext } from "../types";
import {
  categoryFields,
  listBrands,
  listCategories,
  listOf,
  readProduct,
  type Rec,
} from "./lookups";
import { asRec, ID_PATTERN, PRODUCT_ID_PATTERN } from "./read";
import { MAX_MONEY, objectSchema, writeTool } from "./writeCommon";

/**
 * Work on many records at once, and the changes that remove or reverse
 * something: order status (confirm, cancel, deliver, refund), product price,
 * discount and stock, and deleting products, coupons, banners, categories and
 * brands. Each is behind a confirm card that lists every record it will touch.
 *
 * `preview` builds that list (only for the card, never for the AI) and pins
 * the exact records, so a Yes never acts on something the card did not show.
 * `call` reads each record again and re-checks it before changing it.
 */

const MAX_BATCH = 50;
const MAX_DELETE = 20;

const taka = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) ? `৳${n.toLocaleString("en-IN")}` : "";
};

/** Runs `fn` over `items` a few at a time, keeping order. */
const mapLimited = async <T, R>(items: T[], fn: (item: T) => Promise<R>, limit = 5): Promise<R[]> => {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      out[index] = await fn(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
};

const tally = (results: boolean[]) => ({
  done: results.filter(Boolean).length,
  failed: results.filter((ok) => !ok).length,
});

// ---------------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------------

/**
 * Which status an order may move to from which. The status route adjusts
 * stock and the customer's counters on every call and does not check the old
 * status, so a wrong move (cancelling twice) would count stock back twice:
 * only these moves are made.
 */
const ORDER_MOVES: Record<string, string[]> = {
  Confirmed: ["Pending"],
  Cancelled: ["Pending", "Confirmed", "Payment Received", "Packaging"],
  Delivered: ["Confirmed", "Payment Received", "Packaging", "Tracking Id Added", "Parcel Sent"],
  "Delivery Failed": ["Confirmed", "Packaging", "Tracking Id Added", "Parcel Sent"],
  Refunded: ["Delivered", "Refund Request", "Refund Request Accepted"],
};
const NEW_STATUSES = Object.keys(ORDER_MOVES);

type OrderStatusArgs = {
  status: string;
  orders?: string[];
  allWithStatus?: string;
  reason?: string;
  orderIds?: string[];
};

const readOrder = async (ctx: ToolContext, id: string): Promise<Rec | null> => {
  try {
    const body = await ctx.api.get(`/orders/single-order/${id}`);
    const order = asRec(asRec(body).result);
    return typeof order.orderId === "string" ? order : null;
  } catch (error) {
    if (error instanceof AdminApiError && error.status === 404) return null;
    throw error;
  }
};

const customerOf = (order: Rec) => {
  const user = order.userId;
  const userId = typeof user === "string" ? user : asRec(user)._id;
  return userId ? String(userId) : undefined;
};

interface Deletable {
  kind: string;
  permission: string;
  what: string;
  ids: string;
  pattern: string;
  adminPath: string;
  /** The shop's own records; products are read one by one instead. */
  list?(ctx: ToolContext): Promise<Rec[]>;
  idOf(record: Rec): string;
  /** What else the merchant may have called it. */
  nameOf?(record: Rec): unknown;
  title(record: Rec): string;
  detail?(record: Rec): string;
  remove(ctx: ToolContext, record: Rec): Promise<unknown>;
}

const DELETABLE: Deletable[] = [
  {
    kind: "products",
    permission: "products.delete",
    what: "products for good (to take one off the shop but keep it, use update_products with isActive false)",
    ids: "productIds from list_products",
    pattern: PRODUCT_ID_PATTERN,
    adminPath: "/products",
    idOf: (r) => String(r.id),
    title: (r) => String(r.name ?? r.id),
    detail: (r) => [String(r.id), taka(r.discountPrice || r.price), `স্টক ${r.availableQuantity ?? "?"}`].filter(Boolean).join(" · "),
    remove: (ctx, r) => ctx.api.remove(`/products/delete/${r.id}`),
  },
  {
    kind: "coupons",
    permission: "marketing.coupons",
    what: "coupons",
    ids: "coupon codes (placeholders exactly as given)",
    pattern: "\\S",
    adminPath: "/coupon-codes",
    list: async (ctx) => listOf(await ctx.api.get("/coupons/get-all")),
    idOf: (r) => String(r._id),
    nameOf: (r) => r.couponCode,
    title: (r) => String(r.couponCode),
    remove: (ctx, r) => ctx.api.remove(`/coupons/delete/${r._id}`),
  },
  {
    kind: "banners",
    permission: "marketing.banners",
    what: "storefront banners",
    ids: "the _ids from list_banners",
    pattern: "\\S",
    adminPath: "/banners",
    list: async (ctx) => listOf(await ctx.api.get("/banners/get-all")),
    idOf: (r) => String(r._id),
    title: (r) => `ব্যানার (${r.bannerType ?? "main"})`,
    detail: (r) => String(r.redirectUrl ?? "").slice(0, 120),
    remove: (ctx, r) => ctx.api.removeBanner(String(r.imageUrl)),
  },
  {
    kind: "categories",
    permission: "catalog.manage",
    what: "categories. Their products stay but keep pointing to the deleted category, so move the products first",
    ids: "category names",
    pattern: "\\S",
    adminPath: "/categories",
    list: listCategories,
    idOf: (r) => String(r.id),
    nameOf: (r) => r.name,
    title: (r) => String(r.name),
    remove: (ctx, r) => ctx.api.remove(`/categories/delete/${r.id}`),
  },
  {
    kind: "brands",
    permission: "catalog.manage",
    what: "brands. Their products stay but keep pointing to the deleted brand, so change those products first",
    ids: "brand names",
    pattern: "\\S",
    adminPath: "/brands",
    list: listBrands,
    idOf: (r) => String(r.id),
    nameOf: (r) => r.name,
    title: (r) => String(r.name),
    remove: (ctx, r) => ctx.api.remove(`/brands/delete/${r.id}`),
  },
];

/** The shop's own records matching the call, by id or by name. */
const findRecords = async (ctx: ToolContext, d: Deletable, ids: string[]) => {
  const all = d.list ? await d.list(ctx) : await mapLimited(ids, (id) => readProduct(ctx, id));
  const found = new Set<Rec>();
  const missing: string[] = [];
  for (const id of ids) {
    const key = id.trim().toLowerCase();
    const record =
      all.find((r) => r && d.idOf(r) === id) ??
      all.find((r) => r && d.nameOf && String(d.nameOf(r) ?? "").trim().toLowerCase() === key);
    if (record) found.add(record);
    else missing.push(id);
  }
  return { found: [...found], missing };
};

/** Why a product cannot take this change, for the card; "" when it can. */
const whyNot = (
  item: { price?: number; discountPrice?: number; isActive?: boolean },
  product: Rec,
  categoryKnown: boolean,
): string => {
  const price = item.price ?? Number(product.price);
  if (item.discountPrice !== undefined && item.discountPrice > price) return "বিক্রির দাম মূল দামের বেশি";
  if (item.isActive && product.isPreOrder) return "এটি প্রি-অর্ডার প্রোডাক্ট";
  if (!categoryKnown) return "ক্যাটাগরি পাওয়া যায়নি";
  return "";
};

export const bulkTools = [
  writeTool<OrderStatusArgs>({
    name: "change_order_status",
    description:
      "Change the status of one or many orders at once (up to 50): status Confirmed, Cancelled, Delivered, Delivery Failed or Refunded. Name the orders (their order numbers, placeholders exactly as given) in orders, OR pass allWithStatus to take every order now in that status (\"confirm all pending orders\" is status Confirmed, allWithStatus Pending). Orders that cannot move to that status are listed and left as they are. reason is optional and saved as a staff note the customer does not see. The merchant sees every order on the confirm card before anything changes.",
    permissions: ["orders.update"],
    danger: false,
    schema: {
      ...objectSchema({
        status: { type: "string", enum: NEW_STATUSES },
        orders: {
          type: "array",
          minItems: 1,
          maxItems: MAX_BATCH,
          uniqueItems: true,
          items: { type: "string", pattern: ID_PATTERN },
        },
        allWithStatus: {
          type: "string",
          enum: [...new Set(Object.values(ORDER_MOVES).flat())],
        },
        reason: { type: "string", minLength: 1, maxLength: 300 },
        // Set by preview: the orders the card showed. Yes acts on these only.
        orderIds: {
          type: "array",
          minItems: 1,
          maxItems: MAX_BATCH,
          uniqueItems: true,
          items: { type: "string", pattern: ID_PATTERN },
        },
      }),
      required: ["status"],
    },
    check(args) {
      if (!args.orders && !args.allWithStatus && !args.orderIds) {
        throw new AdminApiError(400, "Name the orders, or pass allWithStatus.");
      }
    },
    async preview(args, ctx): Promise<ActionPreview> {
      let orders: Rec[];
      let left = 0;
      if (args.allWithStatus) {
        const body = await ctx.api.get("/orders/get-all", {
          page: 1,
          size: MAX_BATCH,
          orderStatus: args.allWithStatus,
        });
        orders = listOf(body).filter((o) => typeof o.orderId === "string");
        left = Math.max(0, (Number(asRec(body).totalCount) || 0) - orders.length);
      } else {
        orders = (await mapLimited(args.orders ?? args.orderIds ?? [], (id) => readOrder(ctx, id))).filter(
          (o): o is Rec => Boolean(o),
        );
      }
      if (!orders.length) throw new AdminApiError(404, "No matching orders were found.");
      const from = ORDER_MOVES[args.status] ?? [];
      const movable = orders.filter((o) => from.includes(String(o.orderStatus)));
      if (!movable.length) {
        throw new AdminApiError(409, `None of these orders can be set to ${args.status} from their current status.`);
      }
      return {
        items: [
          ...orders.map((o) => {
          const ok = from.includes(String(o.orderStatus));
          const who = [o.name, taka(o.totalAmount)].filter(Boolean).join(" · ");
          return {
            title: String(o.orderId ?? "").slice(0, 40) || "Order",
            detail: ok
              ? `${who} · ${o.orderStatus} → ${args.status}`
              : `${who} · এখন ${o.orderStatus}, বাদ যাবে`,
            ...(ok ? {} : { skip: true }),
          };
          }),
          ...(left
            ? [{ title: `আরও ${left}টি অর্ডার`, detail: `একবারে সর্বোচ্চ ${MAX_BATCH}টি হয়, এগুলোর জন্য পরে আবার বলুন`, skip: true }]
            : []),
        ],
        args: {
          status: args.status,
          orderIds: movable.map((o) => String(o.orderId)),
          ...(args.reason ? { reason: args.reason } : {}),
        },
        count: movable.length,
      };
    },
    async call(args, ctx) {
      const ids = args.orderIds ?? args.orders ?? [];
      const from = ORDER_MOVES[args.status] ?? [];
      // One at a time: each move changes stock and the customer's counters.
      const results: boolean[] = [];
      for (const id of ids.slice(0, MAX_BATCH)) {
        const order = await readOrder(ctx, id);
        if (!order || !from.includes(String(order.orderStatus))) {
          results.push(false);
          continue;
        }
        try {
          const userId = customerOf(order);
          await ctx.api.patch(`/orders/update/${order.orderId}`, {
            newStatus: args.status,
            // The customer reads this on their tracking page.
            message: `Order ${args.status}`,
            ...(userId ? { userId } : {}),
          });
          results.push(true);
        } catch {
          results.push(false);
          continue;
        }
        if (args.reason) {
          // The reason is for staff. The order has changed whether or not it is saved.
          await ctx.api
            .patch(`/orders/add/note/${order.orderId}`, {
              note: { name: ctx.userName || "Advance AI", message: `${args.status}: ${args.reason}` },
            })
            .catch(() => undefined);
        }
      }
      return { ok: true, ...tally(results), adminPath: "/orders" };
    },
  }),

  // -------------------------------------------------------------------------
  // Products: price, discount, stock, visibility, category, many at once
  // -------------------------------------------------------------------------

  writeTool<{
    items: {
      productId: string;
      price?: number;
      discountPrice?: number;
      removeDiscount?: boolean;
      buyingPrice?: number;
      stock?: number;
      isActive?: boolean;
      categoryId?: number;
    }[];
  }>({
    name: "update_products",
    description:
      "Change one or many products at once (up to 50): price (the regular price), discountPrice (what the customer pays now; must not be above the price), removeDiscount true to end a discount, buyingPrice, stock, isActive (shown in the shop or hidden), categoryId (the number from list_categories). productId is the code from list_products. Use this for any price, discount or bulk change; the merchant sees every product with its old and new values before anything changes.",
    permissions: ["products.update"],
    schema: {
      ...objectSchema({
        items: {
          type: "array",
          minItems: 1,
          maxItems: MAX_BATCH,
          items: {
            ...objectSchema({
              productId: { type: "string", pattern: PRODUCT_ID_PATTERN },
              price: { type: "number", exclusiveMinimum: 0, maximum: MAX_MONEY },
              discountPrice: { type: "number", exclusiveMinimum: 0, maximum: MAX_MONEY },
              removeDiscount: { type: "boolean", enum: [true] },
              buyingPrice: { type: "number", minimum: 0, maximum: MAX_MONEY },
              stock: { type: "integer", minimum: 0, maximum: 1_000_000 },
              isActive: { type: "boolean" },
              categoryId: { type: "integer", minimum: 0 },
            }),
            required: ["productId"],
            minProperties: 2,
          },
        },
      }),
      required: ["items"],
    },
    check(args) {
      for (const item of args.items) {
        if (item.removeDiscount && item.discountPrice !== undefined) {
          throw new AdminApiError(400, "Give either discountPrice or removeDiscount, not both.");
        }
        if (item.price !== undefined && item.discountPrice !== undefined && item.discountPrice > item.price) {
          throw new AdminApiError(400, "The discount price cannot be above the price.");
        }
      }
    },
    async preview(args, ctx) {
      const products = await mapLimited(args.items, (item) => readProduct(ctx, item.productId));
      const categories = args.items.some((i) => i.categoryId !== undefined) ? await listCategories(ctx) : [];
      const categoryName = (id: number) => categories.find((c) => Number(c.id) === id)?.name;
      const missing = products.filter((p) => !p).length;
      if (missing === products.length) throw new AdminApiError(404, "None of these products were found.");
      return {
        items: args.items.map((item, i) => {
          const p = products[i];
          if (!p) return { title: "অজানা প্রোডাক্ট", detail: "পাওয়া যায়নি, বাদ যাবে", skip: true };
          const parts: string[] = [];
          const price = item.price ?? Number(p.price);
          if (item.price !== undefined) parts.push(`দাম ${taka(p.price)} → ${taka(item.price)}`);
          if (item.discountPrice !== undefined) parts.push(`বিক্রির দাম ${taka(p.discountPrice)} → ${taka(item.discountPrice)}`);
          if (item.removeDiscount) parts.push(`ছাড় বাদ: ${taka(price)}`);
          if (item.buyingPrice !== undefined) parts.push(`কেনা দাম → ${taka(item.buyingPrice)}`);
          if (item.stock !== undefined) parts.push(`স্টক ${p.availableQuantity ?? "?"} → ${item.stock}`);
          if (item.isActive !== undefined) parts.push(item.isActive ? "দোকানে দেখাবে" : "দোকান থেকে লুকাবে");
          if (item.categoryId !== undefined) parts.push(`ক্যাটাগরি ${p.productCategory} → ${categoryName(item.categoryId) ?? "?"}`);
          const bad = whyNot(item, p, item.categoryId === undefined || Boolean(categoryName(item.categoryId)));
          return {
            title: String(p.name ?? "").slice(0, 80),
            detail: bad ? `${bad}, বাদ যাবে` : parts.join(" · "),
            ...(bad ? { skip: true } : {}),
          };
        }),
        count: args.items.length - missing,
      };
    },
    async call(args, ctx) {
      const results: boolean[] = [];
      for (const item of args.items.slice(0, MAX_BATCH)) {
        try {
          const p = await readProduct(ctx, item.productId);
          if (!p || whyNot(item, p, true)) throw new Error("cannot change");
          const category = item.categoryId !== undefined ? await categoryFields(ctx, item.categoryId) : undefined;
          const price = item.price ?? Number(p.price);
          let discountPrice = item.discountPrice;
          if (item.removeDiscount) discountPrice = price;
          // A new price below the old sale price would leave the sale price above it.
          if (discountPrice === undefined && item.price !== undefined && Number(p.discountPrice) > item.price) {
            discountPrice = item.price;
          }
          if (discountPrice !== undefined && discountPrice > price) throw new Error("discount above price");
          await ctx.api.patch(`/products/update/${item.productId}`, {
            ...(item.price !== undefined ? { price: item.price } : {}),
            ...(discountPrice !== undefined ? { discountPrice } : {}),
            ...(item.buyingPrice !== undefined ? { buyingPrice: item.buyingPrice } : {}),
            ...(item.stock !== undefined ? { availableQuantity: item.stock } : {}),
            ...(item.isActive !== undefined ? { isAvailable: item.isActive } : {}),
            // The old sub category belongs to the old category.
            ...(category ? { ...category, subCategory: "", subCategorySlug: "", subCategoryId: null } : {}),
          });
          results.push(true);
        } catch {
          results.push(false);
        }
      }
      return { ok: true, ...tally(results), adminPath: "/products" };
    },
  }),

  // -------------------------------------------------------------------------
  // Deleting. There is no trash: every one of these is final.
  // -------------------------------------------------------------------------

  ...DELETABLE.map((d) =>
    writeTool<{ ids: string[] }>({
      name: `delete_${d.kind}`,
      description: `Delete ${d.what}. It cannot be undone. Up to ${MAX_DELETE} at once. The merchant sees each one on the confirm card first.`,
      permissions: [d.permission],
      danger: true,
      schema: {
        ...objectSchema({
          ids: {
            type: "array",
            minItems: 1,
            maxItems: MAX_DELETE,
            uniqueItems: true,
            items: { type: "string", minLength: 1, maxLength: 100, pattern: d.pattern },
            description: d.ids,
          },
        }),
        required: ["ids"],
      },
      async preview(args, ctx) {
        const { found, missing } = await findRecords(ctx, d, args.ids);
        if (!found.length) throw new AdminApiError(404, `None of these ${d.kind} were found in this shop.`);
        return {
          items: [
            ...found.map((r) => ({ title: d.title(r).slice(0, 80), ...(d.detail ? { detail: d.detail(r) } : {}) })),
            ...missing.map((m) => ({ title: m.slice(0, 80), detail: "পাওয়া যায়নি, বাদ যাবে", skip: true })),
          ],
          args: { ids: found.map(d.idOf) },
          count: found.length,
        };
      },
      async call(args, ctx) {
        const { found, missing } = await findRecords(ctx, d, args.ids);
        const results: boolean[] = missing.map(() => false);
        for (const record of found) {
          try {
            await d.remove(ctx, record);
            results.push(true);
          } catch {
            results.push(false);
          }
        }
        return { ok: true, ...tally(results), adminPath: d.adminPath };
      },
    }),
  ),
];
