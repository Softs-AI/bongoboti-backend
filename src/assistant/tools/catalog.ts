import { AdminApiError } from "../adminApiClient";
import { isRealDate, listBrands, listCategories, listOf } from "./lookups";
import type { ToolContext } from "../types";
import {
  confirmation,
  imageKeySchema,
  MAX_MONEY,
  nameSchema,
  needSlug,
  objectSchema,
  savedRecord,
  slugSchema,
  writeTool,
} from "./writeCommon";

/**
 * Category, banner and coupon creation. Each sends only what the user gave to
 * the route's own `add-new` endpoint, and returns a small confirmation.
 */

const BANNER_TYPES = ["main", "right", "popup", "small", "bottom"];
// An https link, or a path inside the shop. Never "//host" or "javascript:".
const REDIRECT_PATTERN = "^(https?://[^\\s]{1,500}|/(?!/)[^\\s]{0,500})$";

const sameName = (a: unknown, b: string) =>
  String(a ?? "").trim().toLowerCase() === b.trim().toLowerCase();

/** A category belongs to a product type; with only one there is no question. */
const pickProductType = async (ctx: ToolContext, wanted?: string): Promise<string> => {
  const types = listOf(await ctx.api.get("/product-types/get-all"))
    .map((row) => String(row.name ?? ""))
    .filter(Boolean);
  const match = wanted
    ? types.find((name) => sameName(name, wanted))
    : types.length === 1
      ? types[0]
      : undefined;
  if (!match) {
    throw new AdminApiError(
      400,
      `Ask which product type this category belongs to. Existing: ${types.join(", ") || "none"}.`,
    );
  }
  return match;
};

export const catalogTools = [
  writeTool<{ name: string; slug?: string; description?: string; productType?: string }>({
    name: "create_category",
    description:
      "Create a product category. Only the name is needed; a category with the same name is never made twice. productType is one of the product types in list_catalog_options and may be left out when the shop has only one. A name with no latin letters needs a slug from the user.",
    permissions: ["catalog.manage"],
    check: (args) => void (args.slug ?? needSlug(args.name)),
    schema: {
      ...objectSchema({
        name: nameSchema,
        slug: slugSchema,
        description: { type: "string", minLength: 1, maxLength: 1000 },
        productType: { type: "string", minLength: 1, maxLength: 60, pattern: "\\S" },
      }),
      required: ["name"],
    },
    async preview(args, ctx) {
      if ((await listCategories(ctx)).some((c) => sameName(c.name, args.name))) {
        throw new AdminApiError(409, "A category with this name already exists.");
      }
      const productType = await pickProductType(ctx, args.productType);
      return { args: { ...args, productType } };
    },
    async call(args, ctx) {
      const body = await ctx.api.post("/categories/add-new", {
        name: args.name.trim(),
        productType: await pickProductType(ctx, args.productType),
        slug: args.slug ?? needSlug(args.name),
        categoryType: "product",
        ...(args.description !== undefined ? { description: args.description } : {}),
      });
      const saved = savedRecord(body, "category");
      return confirmation({ id: saved.id, name: saved.name ?? args.name, adminPath: "/categories" });
    },
  }),

  writeTool<{ name: string; imageKey: string; slug?: string; description?: string }>({
    name: "create_brand",
    description:
      "Create a brand: its name and an uploaded logo or picture (imageKey), which the shop requires. Use it when the merchant wants a brand that does not exist yet, for example before create_product names it. A name with no latin letters needs a slug from the user.",
    permissions: ["catalog.manage"],
    check: (args) => void (args.slug ?? needSlug(args.name)),
    schema: {
      ...objectSchema({
        name: nameSchema,
        imageKey: imageKeySchema,
        slug: slugSchema,
        description: { type: "string", minLength: 1, maxLength: 1000 },
      }),
      required: ["name", "imageKey"],
    },
    async preview(args, ctx) {
      if ((await listBrands(ctx)).some((b) => sameName(b.name, args.name))) {
        throw new AdminApiError(409, "A brand with this name already exists.");
      }
      return {};
    },
    async call(args, ctx) {
      const body = await ctx.api.post("/brands/add-new", {
        name: args.name.trim(),
        slug: args.slug ?? needSlug(args.name),
        imageUrl: args.imageKey,
        ...(args.description !== undefined ? { description: args.description } : {}),
      });
      const saved = savedRecord(body, "brand");
      return confirmation({ id: saved.id, name: saved.name ?? args.name, adminPath: "/brands" });
    },
  }),

  writeTool<{
    imageKey: string;
    redirectUrl: string;
    bannerType: string;
  }>({
    name: "create_banner",
    description:
      "Create a storefront banner from an already uploaded image (imageKey) and the page it links to. bannerType picks the slot: main (home carousel), right, popup, small, bottom (brand offer). Ask the user for the slot and the link.",
    permissions: ["marketing.banners"],
    schema: {
      ...objectSchema({
        imageKey: imageKeySchema,
        redirectUrl: { type: "string", maxLength: 600, pattern: REDIRECT_PATTERN },
        bannerType: { type: "string", enum: BANNER_TYPES },
      }),
      required: ["imageKey", "redirectUrl", "bannerType"],
    },
    async call(args, ctx) {
      const body = await ctx.api.post("/banners/add-new", {
        imageUrl: args.imageKey,
        redirectUrl: args.redirectUrl,
        bannerType: args.bannerType,
      });
      const saved = savedRecord(body, "banner");
      return confirmation({ id: saved._id, adminPath: "/banners" });
    },
  }),

  writeTool<{
    couponCode: string;
    discountType: "FIXED" | "PERCENTAGE";
    discountAmount: number;
    minimumOrderAmount: number;
    expiryDate: string;
  }>({
    name: "create_coupon",
    description:
      "Create a coupon code. All five values come from the user: code, FIXED (taka off) or PERCENTAGE, amount, minimum order amount (0 only if the user says no minimum) and the last valid day (YYYY-MM-DD).",
    permissions: ["marketing.coupons"],
    schema: {
      ...objectSchema({
        couponCode: { type: "string", pattern: "^[A-Za-z0-9_-]{2,30}$" },
        discountType: { type: "string", enum: ["FIXED", "PERCENTAGE"] },
        discountAmount: { type: "number", exclusiveMinimum: 0, maximum: MAX_MONEY },
        minimumOrderAmount: { type: "number", minimum: 0, maximum: MAX_MONEY },
        expiryDate: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
      }),
      required: [
        "couponCode",
        "discountType",
        "discountAmount",
        "minimumOrderAmount",
        "expiryDate",
      ],
    },
    check(args) {
      if (args.discountType === "PERCENTAGE" && args.discountAmount > 100) {
        throw new AdminApiError(400, "A percentage discount cannot be more than 100");
      }
      if (!isRealDate(args.expiryDate)) {
        throw new AdminApiError(400, "expiryDate is not a real calendar date");
      }
    },
    async call(args, ctx) {
      const body = await ctx.api.post("/coupons/add-new", {
        couponCode: args.couponCode,
        discountType: args.discountType,
        discountAmount: args.discountAmount,
        minimumOrderAmount: args.minimumOrderAmount,
        expiryDate: args.expiryDate,
      });
      // A code that already exists is answered 201 with no record.
      const saved = savedRecord(body, "coupon");
      return confirmation({
        id: saved._id,
        name: saved.couponCode ?? args.couponCode,
        adminPath: "/coupon-codes",
      });
    },
  }),
];
