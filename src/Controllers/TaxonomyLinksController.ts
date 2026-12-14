import { HttpStatusCode } from "axios";
import { RequestHandler } from "express";
import Brand from "../Models/BrandsModel";
import Category from "../Models/CategoriesModel";
import Origin from "../AdminModels/OriginModel";
import Product from "../Models/ProductsModel";
import ProductType from "../Models/ProductTypeModel";

/**
 * Internal links for brand, category and main-category (product type) pages:
 * what the page should link to, built from what is actually in stock in the
 * catalogue, so every link lands on a page with products.
 *
 *   GET /v1/brands/links/:slug          categories this brand sells in, related
 *                                       brands, its main categories, its origin
 *   GET /v1/categories/links/:slug      top brands in it, sibling categories,
 *                                       its main category
 *   GET /v1/product-types/links/:slug   the categories under it, top brands
 */

type Link = { name: string; slug: string; count: number };

const CACHE_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; value: unknown }>();
const cached = async <T>(key: string, build: () => Promise<T>): Promise<T> => {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value as T;
  const value = await build();
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 2000) cache.delete(cache.keys().next().value as string);
  return value;
};

/** Counts products per `field` within `match`, joined to the real names. */
const countBy = async (
  match: Record<string, unknown>,
  field: "brandSlug" | "categorySlug" | "productType",
  limit: number,
): Promise<Link[]> => {
  const rows: { _id: string; count: number }[] = await Product.aggregate([
    { $match: match },
    { $group: { _id: `$${field}`, count: { $sum: 1 } } },
    { $sort: { count: -1 } },
    { $limit: limit * 2 },
  ]);
  const slugs = rows.map((row) => row._id).filter(Boolean);
  const model: any =
    field === "brandSlug" ? Brand : field === "categorySlug" ? Category : ProductType;
  const docs: { name: string; slug: string }[] = await model
    .find({ slug: { $in: slugs }, ...(field === "categorySlug" ? { categoryType: "product" } : {}) })
    .select("name slug")
    .lean();
  const nameOf = new Map(docs.map((doc) => [doc.slug, doc.name]));
  return rows
    .filter((row) => nameOf.has(row._id))
    .slice(0, limit)
    .map((row) => ({ name: nameOf.get(row._id)!, slug: row._id, count: row.count }));
};

/** The origin most of these products come from, with its hub page if any. */
const mainOrigin = async (match: Record<string, unknown>) => {
  const [top] = await Product.aggregate([
    { $match: match },
    { $group: { _id: { $toUpper: "$origin" }, count: { $sum: 1 } } },
    { $sort: { count: -1 } },
    { $limit: 1 },
  ]);
  if (!top?._id) return null;
  const hub: any = await Origin.findOne({
    name: new RegExp(`^${String(top._id).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
  })
    .select("name slug")
    .lean();
  const country = hub?.name ?? String(top._id).charAt(0) + String(top._id).slice(1).toLowerCase();
  return { name: country, slug: hub?.slug ?? null };
};

const sendLinks = (res: any, value: unknown) =>
  res.status(HttpStatusCode.Ok).json({ success: true, result: value });

export const getBrandLinks: RequestHandler = async (req, res) => {
  const slug = String(req.params.slug ?? "");
  try {
    const value = await cached(`brand:${slug}`, async () => {
      const match = { brandSlug: slug };
      const [categories, productTypes, origin, priceRange] = await Promise.all([
        countBy(match, "categorySlug", 12),
        countBy(match, "productType", 4),
        mainOrigin(match),
        Product.aggregate([
          { $match: { ...match, isAvailable: true } },
          { $group: { _id: null, min: { $min: "$discountPrice" }, max: { $max: "$discountPrice" } } },
        ]),
      ]);
      // Related brands: the brands with most products in this brand's top
      // categories, preferring the same origin.
      const topCategorySlugs = categories.slice(0, 3).map((c) => c.slug);
      const related = topCategorySlugs.length
        ? await countBy(
            { categorySlug: { $in: topCategorySlugs }, brandSlug: { $ne: slug } },
            "brandSlug",
            10,
          )
        : [];
      return {
        categories,
        productTypes,
        relatedBrands: related,
        origin,
        priceRange: priceRange[0] ? { min: priceRange[0].min, max: priceRange[0].max } : null,
      };
    });
    return sendLinks(res, value);
  } catch (error: any) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Failed to build brand links", error: error?.message });
  }
};

export const getCategoryLinks: RequestHandler = async (req, res) => {
  const slug = String(req.params.slug ?? "");
  try {
    const value = await cached(`category:${slug}`, async () => {
      const category: any = await Category.findOne({ slug }).select("productType").lean();
      const match = { categorySlug: slug };
      const [brands, typeCounts] = await Promise.all([
        countBy(match, "brandSlug", 12),
        countBy(match, "productType", 1),
      ]);
      const typeSlug = typeCounts[0]?.slug ?? category?.productType ?? null;
      const productType: any = typeSlug
        ? await ProductType.findOne({ slug: typeSlug }).select("name slug").lean()
        : null;
      const siblings = productType
        ? (await countBy({ productType: productType.slug }, "categorySlug", 13)).filter(
            (c) => c.slug !== slug,
          ).slice(0, 12)
        : [];
      return {
        brands,
        relatedCategories: siblings,
        productType: productType ? { name: productType.name, slug: productType.slug } : null,
      };
    });
    return sendLinks(res, value);
  } catch (error: any) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Failed to build category links", error: error?.message });
  }
};

export const getProductTypeLinks: RequestHandler = async (req, res) => {
  const slug = String(req.params.slug ?? "");
  try {
    const value = await cached(`type:${slug}`, async () => {
      const match = { productType: slug };
      const [categories, brands, otherTypes] = await Promise.all([
        countBy(match, "categorySlug", 30),
        countBy(match, "brandSlug", 16),
        countBy({ productType: { $ne: slug } }, "productType", 8),
      ]);
      return { categories, brands, otherTypes };
    });
    return sendLinks(res, value);
  } catch (error: any) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Failed to build product type links", error: error?.message });
  }
};

/** slug -> number of products, for the sitemap to skip empty pages. */
export const getTaxonomyCounts: RequestHandler = async (_req, res) => {
  try {
    const value = await cached("counts", async () => {
      const group = async (field: string) =>
        Object.fromEntries(
          (
            await Product.aggregate([{ $group: { _id: `$${field}`, count: { $sum: 1 } } }])
          ).map((row: any) => [row._id, row.count]),
        );
      const [brands, categories, productTypes] = await Promise.all([
        group("brandSlug"),
        group("categorySlug"),
        group("productType"),
      ]);
      return { brands, categories, productTypes };
    });
    return sendLinks(res, value);
  } catch (error: any) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Failed to count products", error: error?.message });
  }
};
