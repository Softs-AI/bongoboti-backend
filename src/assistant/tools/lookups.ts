import { findByName } from "../../Utils/attributeUtils";
import { AdminApiError } from "../adminApiClient";
import type { ToolContext } from "../types";
import { asRec } from "./read";

/**
 * Finding the shop's own records before a write. A product stores its
 * category's and brand's name, slug and number together, so all three are read
 * from the shop's lists here, never taken from the model.
 */

export type Rec = Record<string, any>;

export const listOf = (body: unknown): Rec[] => {
  const list = asRec(body).results;
  return (Array.isArray(list) ? list : []).map(asRec);
};

const same = (a: unknown, b: string) =>
  String(a ?? "").trim().toLowerCase() === b.trim().toLowerCase();

const names = (rows: Rec[]) =>
  rows
    .map((row) => String(row.name ?? "").slice(0, 60))
    .filter(Boolean)
    .slice(0, 40)
    .join(", ");

export const listCategories = async (ctx: ToolContext) =>
  listOf(await ctx.api.get("/categories/get-all", { categoryType: "product" }));

export const listBrands = async (ctx: ToolContext) =>
  listOf(await ctx.api.get("/brands/get-all"));

export const categoryFields = async (ctx: ToolContext, categoryId: number) => {
  const category = (await listCategories(ctx)).find((c) => Number(c.id) === categoryId);
  if (!category) {
    throw new AdminApiError(404, "This shop has no such category. Look it up with list_categories.");
  }
  return {
    categoryId: Number(category.id),
    productCategory: String(category.name),
    categorySlug: String(category.slug),
    productType: String(category.productType),
  };
};

export const brandFields = async (ctx: ToolContext, wanted: string) => {
  const brands = await listBrands(ctx);
  const brand = brands.find((b) => same(b.name, wanted));
  if (!brand) {
    throw new AdminApiError(
      400,
      `This shop has no brand named "${wanted.slice(0, 60)}". Ask which brand to use, or create it with create_brand. Existing brands: ${names(brands) || "none"}.`,
    );
  }
  return {
    brandId: Number(brand.id),
    brand: String(brand.name),
    brandSlug: String(brand.slug),
  };
};

export type AttributeArg = { attribute: string; values: string[] };

/**
 * The chosen values as `optionIds`. Only the named attributes are replaced;
 * `current` keeps the product's values of every other one.
 */
export const optionFields = async (
  ctx: ToolContext,
  wanted: AttributeArg[] | undefined,
  current: string[] = [],
) => {
  if (!wanted) return {};
  const rows = listOf(await ctx.api.get("/attributes"));
  const ids = new Set(current.map(String));
  for (const { attribute, values } of wanted) {
    const row: any = findByName(rows as any[], attribute);
    if (!row) {
      throw new AdminApiError(
        400,
        `This shop has no attribute named "${attribute.slice(0, 60)}". Existing: ${names(rows) || "none"}.`,
      );
    }
    for (const value of row.values) ids.delete(String(value._id));
    for (const name of values) {
      const value: any = findByName(row.values, name);
      if (!value) {
        throw new AdminApiError(
          400,
          `${row.name} has no value "${name.slice(0, 60)}". Existing: ${names(row.values) || "none"}.`,
        );
      }
      ids.add(String(value._id));
    }
  }
  return { optionIds: [...ids] };
};

/** The product by its code, or null when the shop has none. */
export const readProduct = async (ctx: ToolContext, productId: string): Promise<Rec | null> => {
  try {
    const product = asRec(asRec(await ctx.api.get(`/products/single/${productId}`)).result);
    return product.id === productId ? product : null;
  } catch (error) {
    if (error instanceof AdminApiError && error.status === 404) return null;
    throw error;
  }
};

export const isRealDate = (value: string) => {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
