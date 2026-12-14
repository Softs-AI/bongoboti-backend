import Brand from "../Models/BrandsModel";
import Category from "../Models/CategoriesModel";
import Product from "../Models/ProductsModel";
import ProductType from "../Models/ProductTypeModel";
import SubCategory from "../Models/SubCategoriesModel";

/**
 * Products copy their brand / category / product type (name + slug) onto
 * themselves, and every listing page filters on those copies. Renaming a
 * brand or category used to leave the products behind on the old slug, so they
 * silently vanished from the renamed page (41 category and 8 brand products
 * had, plus 722 products stored a category name instead of its slug). These
 * helpers keep the copies in step and remember the old slug so the old URL
 * redirects instead of 404-ing.
 */

/** "  Dr.Melaxin " / "-drmelaxin" / "Hair & Body" -> "drmelaxin", "hair-body". */
export const normalizeSlug = (value: unknown): string =>
  String(value ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/['’.]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** Cleans name/slug on an incoming create or update body (in place). */
export const cleanTaxonomyBody = (body: any) => {
  if (!body || typeof body !== "object") return body;
  if (typeof body.name === "string") body.name = body.name.trim().replace(/\s+/g, " ");
  if (body.slug !== undefined) {
    body.slug = normalizeSlug(body.slug) || normalizeSlug(body.name);
  }
  // Never let a client overwrite the redirect history directly.
  delete body.previousSlugs;
  return body;
};

const rememberSlug = async (model: any, filter: any, oldSlug?: string, newSlug?: string) => {
  if (!oldSlug || !newSlug || oldSlug === newSlug) return;
  await model.updateOne(filter, { $addToSet: { previousSlugs: oldSlug } });
  // If the page moved back to a slug it once had, that slug is live again.
  await model.updateOne(filter, { $pull: { previousSlugs: newSlug } });
};

export const syncBrandProducts = async (before: any, after: any) => {
  if (!before || !after) return 0;
  if (before.slug === after.slug && before.name === after.name) return 0;
  const res = await Product.updateMany(
    { $or: [{ brandId: after.id }, { brandSlug: before.slug }] },
    { $set: { brand: after.name, brandSlug: after.slug, brandId: after.id } },
  );
  await rememberSlug(Brand, { _id: after._id }, before.slug, after.slug);
  return res.modifiedCount ?? 0;
};

export const syncCategoryProducts = async (before: any, after: any) => {
  if (!before || !after) return 0;
  if (before.slug === after.slug && before.name === after.name) return 0;
  const res = await Product.updateMany(
    { $or: [{ categoryId: after.id }, { categorySlug: before.slug }] },
    {
      $set: {
        productCategory: after.name,
        categorySlug: after.slug,
        categoryId: after.id,
      },
    },
  );
  await SubCategory.updateMany(
    { categoryId: after.id },
    { $set: { category: after.name, categorySlug: after.slug } },
  );
  await rememberSlug(Category, { _id: after._id }, before.slug, after.slug);
  return res.modifiedCount ?? 0;
};

export const syncProductTypeProducts = async (before: any, after: any) => {
  if (!before || !after || before.slug === after.slug) return 0;
  const res = await Product.updateMany(
    { productType: { $in: [before.slug, before.name] } },
    { $set: { productType: after.slug } },
  );
  await Category.updateMany(
    { productType: before.slug },
    { $set: { productType: after.slug } },
  );
  await rememberSlug(ProductType, { _id: after._id }, before.slug, after.slug);
  return res.modifiedCount ?? 0;
};

/**
 * Finds a brand/category/product type by its current slug, else by a slug it
 * used to have, else by the cleaned-up form of the requested slug. The caller
 * compares `result.slug` with what was asked for and redirects when they differ.
 */
export const findBySlugOrPrevious = async (model: any, slug: string) => {
  const requested = String(slug ?? "");
  const current = await model.findOne({ slug: requested });
  if (current) return current;
  const previous = await model.findOne({ previousSlugs: requested });
  if (previous) return previous;
  const cleaned = normalizeSlug(requested);
  if (cleaned && cleaned !== requested) {
    return (
      (await model.findOne({ slug: cleaned })) ??
      (await model.findOne({ previousSlugs: cleaned }))
    );
  }
  return null;
};
