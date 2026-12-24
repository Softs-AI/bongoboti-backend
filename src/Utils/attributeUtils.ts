/**
 * The rules behind product attributes. Nothing here knows which attributes
 * exist: the admin defines them and every function takes them as data.
 */
import { normalizeSlug } from "./slug";

export type AttributeValue = {
  _id: string;
  name: string;
  slug: string;
  previousSlugs: string[];
  imageUrl?: string;
  brief?: string;
  description?: string;
  metaTitle?: string;
  metaDescription?: string;
  keywords?: string;
  sortOrder: number;
};

export type AttributeDoc = {
  _id: string;
  name: string;
  slug: string;
  previousSlugs?: string[];
  sortOrder: number;
  showInFilters: boolean;
  showInMenu: boolean;
  showOnHome: boolean;
  values: AttributeValue[];
};

export type ProductAttribute = {
  name: string;
  slug: string;
  values: { _id: string; name: string; slug: string }[];
};

/** Query keys the product lists already read, so no attribute may take them. */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set(
  [
    "page", "size", "q", "query", "sort", "brand", "stock", "id", "name",
    "productCategory", "subCategory", "productType", "showInHome",
    "isTopSelling", "isFeatured", "isCombo", "isOnSale", "isAvailable",
    "isNewArrival", "isBestSeller", "minPrice", "maxPrice",
    "category", "search", "searchQuery", "search-query", "tag", "featured", "redirect",
  ].flatMap((key) => [key, normalizeSlug(key)]),
);

export const attributeSlug = (name: string): string => normalizeSlug(name);

const nameKey = (name: string) =>
  String(name ?? "").trim().replace(/\s+/g, " ").toLowerCase();

export const findByName = <T extends { name: string }>(list: T[], name: string): T | undefined =>
  list.find((item) => nameKey(item.name) === nameKey(name));

const byOrder = <T extends { sortOrder: number; name: string }>(a: T, b: T) =>
  a.sortOrder - b.sortOrder || a.name.localeCompare(b.name);

/** One clause per attribute named in the query: any of its values, all attributes. */
export const attributeClauses = (query: Record<string, unknown>, attrs: AttributeDoc[]) =>
  [...attrs].sort(byOrder).flatMap((attr) => {
    const raw = [attr.slug, ...(attr.previousSlugs ?? [])]
      .map((slug) => query[slug])
      .find((item) => item !== undefined);
    const wanted = (Array.isArray(raw) ? raw : [raw])
      .flatMap((item) => String(item ?? "").split(","))
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean);
    if (!wanted.length) return [];
    const ids = attr.values
      .filter((v) => wanted.some((slug) => v.slug === slug || v.previousSlugs?.includes(slug)))
      .map((v) => String(v._id));
    return [{ optionIds: { $in: ids } }];
  });

export const describeProduct = (
  optionIds: unknown[] | undefined,
  attrs: AttributeDoc[],
): ProductAttribute[] => {
  const chosen = new Set((optionIds ?? []).map(String));
  return [...attrs].sort(byOrder).flatMap((attr) => {
    const values = [...attr.values]
      .sort(byOrder)
      .filter((v) => chosen.has(String(v._id)))
      .map((v) => ({ _id: String(v._id), name: v.name, slug: v.slug }));
    return values.length ? [{ name: attr.name, slug: attr.slug, values }] : [];
  });
};

/**
 * What tells the members of a variant group apart: their values of the
 * attributes that differ between them.
 */
export const variantLabels = (
  group: { _id: unknown; name: string; optionIds?: unknown[] }[],
  attrs: AttributeDoc[],
): Map<string, string> => {
  if (group.length < 2) return new Map(group.map((m) => [String(m._id), ""]));

  const described = group.map((member) => ({
    member,
    bySlug: new Map(
      describeProduct(member.optionIds, attrs).map((a) => [a.slug, a.values.map((v) => v.name).join(", ")]),
    ),
  }));
  const differing = [...attrs]
    .sort(byOrder)
    .filter((a) => new Set(described.map((d) => d.bySlug.get(a.slug) ?? "")).size > 1);
  const labels = described.map((d) =>
    differing.map((a) => d.bySlug.get(a.slug)).filter(Boolean).join(" / "),
  );
  return new Map(
    described.map((d, i) => {
      const unique = labels[i] && labels.indexOf(labels[i]) === labels.lastIndexOf(labels[i]);
      return [String(d.member._id), unique ? labels[i] : d.member.name];
    }),
  );
};

/** A product as the APIs send it: with readable attributes and variant labels. */
export const presentProduct = <T extends Record<string, any>>(product: T, attrs: AttributeDoc[]) => {
  // Unpopulated variants are bare ids and have nothing to label.
  const variants: any[] = (product.variants ?? []).filter((v: any) => v?.name !== undefined);
  const labels = variantLabels([product as any, ...variants], attrs);
  return {
    ...product,
    attributes: describeProduct(product.optionIds, attrs),
    variantLabel: labels.get(String(product._id)) ?? "",
    variants: variants.length
      ? variants.map((v) => ({
          ...v,
          attributes: describeProduct(v.optionIds, attrs),
          variantLabel: labels.get(String(v._id)) ?? "",
        }))
      : (product.variants ?? []),
  };
};

/** Values whose name matches `pattern` (a regular expression source), for search. */
export const matchingValues = (pattern: string, attrs: AttributeDoc[]) => {
  const expression = new RegExp(pattern, "i");
  return attrs.flatMap((attribute) =>
    attribute.values.filter((v) => expression.test(v.name)).map((value) => ({ attribute, value })),
  );
};

/** Takes a value off a stored attribute; the caller saves it. */
export const removeValue = (attribute: any, valueId: string) => attribute.values.pull(valueId);

/** Equal for two products carrying the same values, whatever their order. */
export const optionKey = (optionIds: unknown[] | undefined) =>
  (optionIds ?? []).map(String).sort().join(",");
