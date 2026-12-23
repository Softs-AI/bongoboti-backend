import { AdminApiError } from "../adminApiClient";
import type { ToolContext } from "../types";
import { isRealDate, listBrands, listCategories, listOf } from "./lookups";
import {
  isObjectId,
  MAX_MONEY,
  nameSchema,
  objectSchema,
  writeTool,
} from "./writeCommon";

/**
 * Edits of what the assistant can already create: a coupon's terms, a
 * category, a brand. "Change it" must never become "delete it and
 * make a new one". Each finds the record in this shop's own list (never by an
 * id the model made up), then sends only the fields being changed. Like every write, each waits for the merchant's Yes.
 */

const DATE_PATTERN = "^\\d{4}-\\d{2}-\\d{2}$";

type CouponEdit = {
  couponCode: string;
  newCode?: string;
  expiryDate?: string;
  minimumOrderAmount?: number;
  discountType?: "FIXED" | "PERCENTAGE";
  discountAmount?: number;
};

const COUPON_FIELDS = ["expiryDate", "minimumOrderAmount", "discountType", "discountAmount"] as const;

/** The coupon by its code in this shop's own list; a new code must be free. */
const findCoupon = async (ctx: ToolContext, args: CouponEdit) => {
  const coupons = listOf(await ctx.api.get("/coupons/get-all"));
  const same = (c: Record<string, any>, code: string) =>
    typeof c.couponCode === "string" && c.couponCode.trim().toLowerCase() === code.trim().toLowerCase();
  const coupon = coupons.find((c) => same(c, args.couponCode));
  if (!coupon || !isObjectId(String(coupon._id))) {
    throw new AdminApiError(404, "This shop has no coupon with that code. Check the code with list_coupons.");
  }
  // Customers type the code at checkout: two coupons may never share one.
  if (args.newCode !== undefined && coupons.some((c) => String(c._id) !== String(coupon._id) && same(c, args.newCode!))) {
    throw new AdminApiError(409, "Another coupon in this shop already uses that code.");
  }
  return { coupons, coupon };
};

const findCategory = async (ctx: ToolContext, categoryId: number) => {
  const category = (await listCategories(ctx)).find((c) => Number(c.id) === categoryId);
  if (!category) {
    throw new AdminApiError(404, "This shop has no such category. Look it up with list_categories.");
  }
  return category;
};

const findBrand = async (ctx: ToolContext, name: string) => {
  const brands = await listBrands(ctx);
  const key = name.trim().toLowerCase();
  const brand = brands.find((b) => String(b.name ?? "").trim().toLowerCase() === key);
  if (!brand) {
    const known = brands.map((b) => String(b.name ?? "").slice(0, 60)).filter(Boolean).slice(0, 30);
    throw new AdminApiError(
      404,
      `This shop has no brand named "${name.slice(0, 60)}"${known.length ? `. Existing brands: ${known.join(", ")}` : ""}.`,
    );
  }
  return brand;
};

export const editTools = [
  writeTool<CouponEdit>({
    name: "update_coupon",
    description:
      "Change an existing coupon, found by its current code (couponCode): newCode renames the code itself (\"DEKHI223 ke DEKHI500 koro\"), expiryDate (YYYY-MM-DD; a past date stops it), minimumOrderAmount, discountType FIXED/PERCENTAGE, discountAmount. Send the code and only what changes. Use this for any edit of a coupon; never tell the merchant to delete and recreate it.",
    permissions: ["marketing.coupons"],
    schema: {
      ...objectSchema({
        couponCode: { type: "string", pattern: "^[A-Za-z0-9_-]{2,30}$" },
        // Same rule as create_coupon's code.
        newCode: { type: "string", pattern: "^[A-Za-z0-9_-]{2,30}$" },
        expiryDate: { type: "string", pattern: DATE_PATTERN },
        minimumOrderAmount: { type: "number", minimum: 0, maximum: MAX_MONEY },
        discountType: { type: "string", enum: ["FIXED", "PERCENTAGE"] },
        discountAmount: { type: "number", exclusiveMinimum: 0, maximum: MAX_MONEY },
      }),
      required: ["couponCode"],
      minProperties: 2,
    },
    check(args) {
      if (args.expiryDate !== undefined && !isRealDate(args.expiryDate)) {
        throw new AdminApiError(400, "expiryDate is not a real calendar date");
      }
      if (args.discountType === "PERCENTAGE" && (args.discountAmount ?? 0) > 100) {
        throw new AdminApiError(400, "A percentage discount cannot be more than 100");
      }
      if (args.newCode !== undefined && args.newCode.trim().toLowerCase() === args.couponCode.trim().toLowerCase()) {
        throw new AdminApiError(400, "The new code is the same as the current one.");
      }
    },
    // Checked before the card shows, so the merchant never gets a Yes that cannot work.
    async preview(args, ctx) {
      const { coupon } = await findCoupon(ctx, args);
      const was = [
        args.newCode !== undefined ? `কোড ${coupon.couponCode} → ${args.newCode.trim()}` : "",
        args.expiryDate !== undefined && coupon.expiryDate
          ? `মেয়াদ ${String(coupon.expiryDate).slice(0, 10)} → ${args.expiryDate}`
          : "",
      ].filter(Boolean);
      return was.length ? { items: [{ title: String(coupon.couponCode), detail: was.join(" · ") }] } : {};
    },
    async call(args, ctx) {
      const { coupon } = await findCoupon(ctx, args);
      const type = args.discountType ?? coupon.discountType;
      const amount = args.discountAmount ?? Number(coupon.discountAmount);
      if (String(type).toUpperCase() === "PERCENTAGE" && amount > 100) {
        throw new AdminApiError(400, "A percentage discount cannot be more than 100");
      }
      const changes: Record<string, unknown> = {};
      for (const field of COUPON_FIELDS) if (args[field] !== undefined) changes[field] = args[field];
      if (args.newCode !== undefined) changes.couponCode = args.newCode.trim();
      await ctx.api.patch(`/coupons/update/${coupon._id}`, changes);
      return {
        ok: true,
        id: String(coupon._id),
        updated: Object.keys(changes),
        adminPath: "/coupon-codes",
      };
    },
  }),

  writeTool<{ categoryId: number; name?: string; description?: string }>({
    name: "update_category",
    description:
      "Rename a category or change its description. categoryId is the number from list_categories. Its products move to the new name with it; the page address stays the same.",
    permissions: ["catalog.manage"],
    schema: {
      ...objectSchema({
        categoryId: { type: "integer", minimum: 0 },
        name: nameSchema,
        description: { type: "string", minLength: 1, maxLength: 1000 },
      }),
      required: ["categoryId"],
      minProperties: 2,
    },
    async preview(args, ctx) {
      const category = await findCategory(ctx, args.categoryId);
      return { items: [{ title: String(category.name) }] };
    },
    async call(args, ctx) {
      const category = await findCategory(ctx, args.categoryId);
      await ctx.api.patch(`/categories/update/${category.id}`, {
        ...(args.name !== undefined ? { name: args.name.trim() } : {}),
        ...(args.description !== undefined ? { description: args.description } : {}),
      });
      return { ok: true, name: args.name ?? category.name, adminPath: "/categories" };
    },
  }),

  writeTool<{ brand: string; name?: string; description?: string }>({
    name: "update_brand",
    description:
      "Rename a brand or change its description. brand is its current name as the merchant says it. Its products move to the new name with it.",
    permissions: ["catalog.manage"],
    schema: {
      ...objectSchema({
        brand: { type: "string", minLength: 1, maxLength: 100, pattern: "\\S" },
        name: nameSchema,
        description: { type: "string", minLength: 1, maxLength: 1000 },
      }),
      required: ["brand"],
      minProperties: 2,
    },
    async preview(args, ctx) {
      const brand = await findBrand(ctx, args.brand);
      return { items: [{ title: String(brand.name) }] };
    },
    async call(args, ctx) {
      const brand = await findBrand(ctx, args.brand);
      await ctx.api.patch(`/brands/update/${brand.id}`, {
        ...(args.name !== undefined ? { name: args.name.trim() } : {}),
        ...(args.description !== undefined ? { description: args.description } : {}),
      });
      return { ok: true, name: args.name ?? brand.name, adminPath: "/brands" };
    },
  }),
];
