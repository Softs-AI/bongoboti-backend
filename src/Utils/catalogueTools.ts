import Product from "../Models/ProductsModel";
import { getAttributes } from "./attributeStore";
import { describeProduct, matchingValues } from "./attributeUtils";

/**
 * How an AI assistant looks things up in the catalogue. The website chat and
 * the Messenger inbox share it, so prices and stock always come from the
 * database. `known` holds the products found so far: only those can be shown.
 */
const MAX_SEARCH_RESULTS = 12;
const MAX_SHOWN_PRODUCTS = 6;
const MAX_DETAIL_CHARS = 700;

export type Card = {
  _id: string;
  id: string;
  slug: string;
  name: string;
  price: number;
  discountPrice: number;
  mainImageUrl: string;
  images?: string[];
  brand: string;
  productCategory: string;
  isAvailable: boolean;
  variants: string[];
};

const CARD_FIELDS =
  "_id id slug name price discountPrice mainImageUrl brand productCategory isAvailable variants";

const toCard = (p: any): Card => ({
  _id: String(p._id),
  id: p.id,
  slug: p.slug,
  name: p.name,
  price: p.price,
  discountPrice: p.discountPrice,
  mainImageUrl: p.mainImageUrl,
  ...(p.images?.length ? { images: p.images } : {}),
  brand: p.brand,
  productCategory: p.productCategory,
  isAvailable: Boolean(p.isAvailable),
  variants: (p.variants ?? []).map(String),
});

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Product copy is stored as HTML; the model only needs the words. */
const plainText = (value: unknown, max = MAX_DETAIL_CHARS) =>
  typeof value === "string"
    ? value.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim().slice(0, max)
    : undefined;

export type ToolOutcome = { content: string; isError?: boolean; shown?: Card[] };

/** What the customer pays is the discount price, or the price where there is none. */
const upTo = (maxPrice: unknown) =>
  typeof maxPrice === "number" && maxPrice > 0
    ? { $expr: { $lte: [{ $cond: [{ $gt: ["$discountPrice", 0] }, "$discountPrice", "$price"] }, maxPrice] } }
    : {};

export const searchProducts = async (input: unknown, known: Map<string, Card>, maxPrice?: unknown): Promise<ToolOutcome> => {
  const query = typeof input === "string" ? input.trim().slice(0, 100) : "";
  if (!query) return { content: "query must be a non-empty string", isError: true };

  // Same matching as the site search: every word, in any field.
  const words = query.split(/\s+/).filter(Boolean).map(escapeRegex);
  const attributes = await getAttributes();
  const filter = {
    ...upTo(maxPrice),
    $and: words.map((word) => ({
      $or: [
        { name: { $regex: word, $options: "i" } },
        { brand: { $regex: word, $options: "i" } },
        { optionIds: { $in: matchingValues(word, attributes).map((m) => m.value._id) } },
      ],
    })),
  };
  const [total, results] = await Promise.all([
    Product.countDocuments(filter),
    // In stock first: a stocked alternative is a better first pick.
    Product.find(filter).sort({ isAvailable: -1 }).limit(MAX_SEARCH_RESULTS).select(CARD_FIELDS).lean(),
  ]);
  results.forEach((p: any) => known.set(p.id, toCard(p)));
  if (!results.length) {
    return { content: `No products matched "${query}". Try a broader keyword.` };
  }
  return {
    content: JSON.stringify({
      total_matches: total,
      products: results.map((p: any) => ({
        id: p.id,
        slug: p.slug,
        name: p.name,
        brand: p.brand,
        category: p.productCategory,
        price_bdt: p.discountPrice || p.price,
        in_stock: Boolean(p.isAvailable),
      })),
    }),
  };
};

/** Newest products in stock: for "what do you have?", and when a search finds nothing. */
export const browseProducts = async (known: Map<string, Card>, maxPrice?: unknown): Promise<ToolOutcome> => {
  const results = await Product.find({ isAvailable: true, ...upTo(maxPrice) })
    .sort({ createdAt: -1 })
    .limit(MAX_SEARCH_RESULTS)
    .select(CARD_FIELDS)
    .lean();
  results.forEach((p: any) => known.set(p.id, toCard(p)));
  if (!results.length) return { content: `Nothing is in stock${typeof maxPrice === "number" ? ` up to ${maxPrice} BDT` : " right now"}.` };
  return {
    content: `In stock now, newest first: ${JSON.stringify(
      results.map((p: any) => ({ id: p.id, slug: p.slug, name: p.name, price_bdt: p.discountPrice || p.price })),
    )}`,
  };
};

export const searchOrBrowse = async (input: unknown, known: Map<string, Card>, maxPrice?: unknown): Promise<ToolOutcome> => {
  if (typeof input !== "string" || !input.trim()) return browseProducts(known, maxPrice);
  const before = known.size;
  const found = await searchProducts(input, known, maxPrice);
  if (known.size > before || found.content.startsWith("{")) return found;
  return { content: `Nothing matched "${input.trim().slice(0, 100)}". ${(await browseProducts(known, maxPrice)).content}` };
};

export const getProductDetails = async (input: unknown, known: Map<string, Card>, maxChars = MAX_DETAIL_CHARS): Promise<ToolOutcome> => {
  const slug = typeof input === "string" ? input.trim() : "";
  if (!slug) return { content: "slug must be a non-empty string", isError: true };
  const p: any = await Product.findOne({ slug }).select("-buyingPrice").lean();
  if (!p?.id) return { content: `No product with slug "${slug}".`, isError: true };
  known.set(p.id, toCard(p));
  return {
    content: JSON.stringify({
      id: p.id,
      name: p.name,
      brand: p.brand,
      category: p.productCategory,
      price_bdt: p.discountPrice || p.price,
      in_stock: Boolean(p.isAvailable),
      attributes: describeProduct(p.optionIds, await getAttributes()).map((a) => ({
        name: a.name,
        values: a.values.map((v) => v.name),
      })),
      details: plainText(p.details ?? p.productDescription, maxChars),
      how_to_use: plainText(p.howToUse, maxChars),
    }),
  };
};

const MAX_SIMILAR = 6;

/** How alike two products are: shared attribute values first, then the category and the price. Exported for tests. */
export const likeness = (a: any, b: any): number => {
  const price = (p: any) => p.discountPrice || p.price || 0;
  const values = new Set((a.optionIds ?? []).map(String));
  const shared = (b.optionIds ?? []).filter((id: unknown) => values.has(String(id))).length;
  const gap = price(a) ? Math.abs(price(a) - price(b)) / price(a) : 1;
  return shared * 2 + (a.productCategory && a.productCategory === b.productCategory ? 1 : 0) + Math.max(0, 1 - gap * 2);
};

/** Products in stock that are most like this one. */
export const similarProducts = async (input: unknown, known: Map<string, Card>, maxPrice?: unknown): Promise<ToolOutcome> => {
  const slug = typeof input === "string" ? input.trim() : "";
  const one: any = slug ? await Product.findOne({ slug }).select(`${CARD_FIELDS} optionIds`).lean() : null;
  if (!one) return { content: `No product with slug "${slug}". Search first.`, isError: true };
  const others: any[] = await Product.find({ isAvailable: true, slug: { $ne: slug }, ...upTo(maxPrice), $or: [{ optionIds: { $in: one.optionIds ?? [] } }, { productCategory: one.productCategory }] })
    .limit(200)
    .select(`${CARD_FIELDS} optionIds`)
    .lean();
  const best = others.sort((a, b) => likeness(one, b) - likeness(one, a)).slice(0, MAX_SIMILAR);
  if (!best.length) return { content: "Nothing like it is in stock." };
  best.forEach((p) => known.set(p.id, toCard(p)));
  const names = new Map((await getAttributes()).flatMap((a) => a.values.map((v) => [String(v._id), v.name] as const)));
  return {
    content: `In stock, most alike first: ${JSON.stringify(
      best.map((p) => ({
        id: p.id,
        slug: p.slug,
        name: p.name,
        price_bdt: p.discountPrice || p.price,
        in_common: (p.optionIds ?? []).filter((id: unknown) => (one.optionIds ?? []).some((o: unknown) => String(o) === String(id))).map((id: unknown) => names.get(String(id))).filter(Boolean),
      })),
    )}`,
  };
};

export const pickShown = (input: unknown, known: Map<string, Card>): ToolOutcome => {
  const ids = Array.isArray(input)
    ? input.filter((id): id is string => typeof id === "string")
    : [];
  const shown = [...new Set(ids)]
    .map((id) => known.get(id))
    .filter((p): p is Card => Boolean(p))
    .slice(0, MAX_SHOWN_PRODUCTS);
  const unknown = ids.filter((id) => !known.has(id));
  if (!shown.length) {
    return {
      content:
        "None of those IDs came from a search in this turn, so nothing was shown. Search first, then show IDs from the results.",
      isError: true,
    };
  }
  return {
    content: `Shown to the customer: ${shown.map((p) => `${p.id} ${p.name}`).join("; ")}.${
      unknown.length ? ` Not shown (not from a search): ${unknown.join(", ")}.` : ""
    }`,
    shown,
  };
};
