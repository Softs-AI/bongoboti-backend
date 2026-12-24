import { RequestHandler } from "express";
import Brand from "../Models/BrandsModel";
import Category from "../Models/CategoriesModel";
import Product from "../Models/ProductsModel";
import SearchQuery from "../Models/SearchQueryModel";
import { getAttributes } from "../Utils/attributeStore";
import { AttributeDoc, matchingValues } from "../Utils/attributeUtils";

/**
 * Typeahead for the storefront search bar.
 *
 * Deliberately separate from `/products/search`, which returns every matching
 * product with no limit — fine for the results page, far too heavy to fire on
 * each keystroke (a one-letter query pulls the whole catalogue). Everything
 * here is capped and projected down to just what a dropdown row renders.
 */

/** Products shown inline in the dropdown. */
const PRODUCT_LIMIT = 6;
/** Per taxonomy group (brands, categories, concerns). */
const TERM_LIMIT = 4;
/** Popular past searches, both for the empty state and while typing. */
const POPULAR_LIMIT = 6;
/** Shortest past search worth offering back as a suggestion. */
const MIN_POPULAR_LENGTH = 3;

/** Only these fields are needed to draw a suggestion row. */
const SUGGESTION_PRODUCT_FIELDS =
  "slug name brand mainImageUrl price discountPrice isAvailable isPreOrder";

const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export interface SuggestionTerm {
  type: "brand" | "category" | "attribute" | "popular";
  label: string;
  /** Where tapping the row should go. */
  url: string;
}

/**
 * Most-searched terms that actually returned products. Zero-result searches are
 * excluded — suggesting a term we cannot fulfil is worse than suggesting
 * nothing. Scoped to recent activity so the list reflects current demand.
 */
const getPopularSearches = async (
  prefix: string,
  limit: number,
): Promise<SuggestionTerm[]> => {
  const since = new Date();
  since.setDate(since.getDate() - 90);

  const match: any = {
    hasResults: true,
    createdAt: { $gte: since },
    // Stray one and two letter searches are noise, not suggestions.
    $expr: { $gte: [{ $strLenCP: "$normalizedQuery" }, MIN_POPULAR_LENGTH] },
  };
  if (prefix) {
    match.normalizedQuery = { $regex: escapeRegex(prefix), $options: "i" };
  }

  const rows = await SearchQuery.aggregate([
    { $match: match },
    {
      $group: {
        _id: "$normalizedQuery",
        count: { $sum: 1 },
        sampleQuery: { $first: "$query" },
        lastSearchedAt: { $max: "$createdAt" },
      },
    },
    { $sort: { count: -1, lastSearchedAt: -1 } },
    { $limit: limit },
  ]);

  return rows.map((row: any) => ({
    type: "popular" as const,
    label: row.sampleQuery || row._id,
    url: `/search?searchQuery=${encodeURIComponent(row.sampleQuery || row._id)}`,
  }));
};

/** The query split into individual, regex-escaped words. */
const toWords = (query: string) =>
  query.trim().split(/\s+/).filter(Boolean).map(escapeRegex);

/**
 * One typed word matched against every field a shopper might be typing from.
 * Same field set as `/products/search`, so a suggestion never points at a
 * product the results page would then refuse to show.
 */
const matchWord = (word: string, attributes: AttributeDoc[]) => ({
  $or: [
    { name: { $regex: word, $options: "i" } },
    { brand: { $regex: word, $options: "i" } },
    { optionIds: { $in: matchingValues(word, attributes).map((m) => m.value._id) } },
  ],
});

/**
 * Products for the dropdown, best matches first.
 *
 * Matching the query as one contiguous substring means "cosrx snail" finds
 * nothing, because no product literally contains that string. So words are
 * matched independently, in any order and any field, and the tiers below run
 * widest-last so the obvious answer still sits at the top:
 *
 *   1. the whole query starting a name or brand   ("cos" -> COSRX ...)
 *   2. every word matches somewhere               ("cosrx snail" -> COSRX Advanced Snail 96 ...)
 *   3. any one word matches                       ("cosrx snailz" -> still shows COSRX)
 *
 * Tier 3 only runs when the earlier tiers came up short, so the common case
 * stays at two queries and a spare word never drags in unrelated products.
 */
const findRankedProducts = async (query: string) => {
  const words = toWords(query);
  const attributes = await getAttributes();
  const sort = { isAvailable: -1, totalSold: -1, _id: 1 } as const;

  const fetch = (filter: any) =>
    Product.find(filter)
      .select(SUGGESTION_PRODUCT_FIELDS)
      .sort(sort)
      .limit(PRODUCT_LIMIT)
      .lean();

  // Start of the value, or start of any word within it.
  const prefix = { $regex: `(^|\\s)${escapeRegex(query)}`, $options: "i" };

  const [prefixMatches, allWordMatches] = await Promise.all([
    fetch({ $or: [{ name: prefix }, { brand: prefix }] }),
    words.length ? fetch({ $and: words.map((w) => matchWord(w, attributes)) }) : Promise.resolve([]),
  ]);

  const merged: any[] = [];
  const seen = new Set<string>();
  const add = (rows: any[]) => {
    for (const row of rows) {
      const key = String(row._id);
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(row);
    }
  };

  add(prefixMatches);
  add(allWordMatches);
  if (merged.length >= PRODUCT_LIMIT) return merged.slice(0, PRODUCT_LIMIT);

  // Single-word queries are already as loose as tier 3 would be, and one or two
  // letter words match almost everything — neither is worth another round trip.
  const looseWords = words.filter((word) => word.length >= 3);
  if (words.length > 1 && looseWords.length) {
    add(await fetch({ $or: looseWords.map((w) => matchWord(w, attributes)) }));
  }

  return merged.slice(0, PRODUCT_LIMIT);
};

/**
 * GET /v1/products/suggestions?query=
 *
 * With no query, returns trending searches for the dropdown's empty state.
 * With one, returns matching brands / categories / concerns plus a short list
 * of products. Never errors at the caller: a broken typeahead must not be able
 * to block someone from searching.
 */
export const getSearchSuggestions: RequestHandler = async (req, res) => {
  try {
    const rawQuery = String(req.query.query ?? "").trim();
    const query = rawQuery.slice(0, 100);

    // Empty box: show what other people are searching for.
    if (!query) {
      const trending = await getPopularSearches("", POPULAR_LIMIT);
      return res.status(200).json({
        status: true,
        message: "Trending searches retrieved",
        result: { query: "", terms: [], products: [], trending },
      });
    }

    // "cosrx snail" should still surface the COSRX brand row, so taxonomy names
    // match on any single word instead of the query as one contiguous string.
    const namePattern = {
      $or: toWords(query).map((word) => ({
        name: { $regex: word, $options: "i" },
      })),
    };

    const [brands, categories, attributes, products, popular] = await Promise.all([
      Brand.find(namePattern).select("name slug").limit(TERM_LIMIT).lean(),
      Category.find(namePattern).select("name slug").limit(TERM_LIMIT).lean(),
      getAttributes(),
      findRankedProducts(query),
      getPopularSearches(query, TERM_LIMIT),
    ]);

    const terms: SuggestionTerm[] = [
      ...popular,
      ...brands.map((brand: any) => ({
        type: "brand" as const,
        label: brand.name,
        url: `/brand/${brand.slug}`,
      })),
      ...categories.map((category: any) => ({
        type: "category" as const,
        label: category.name,
        url: `/category/${category.slug}`,
      })),
      ...toWords(query)
        .flatMap((word) => matchingValues(word, attributes))
        .slice(0, TERM_LIMIT)
        .map(({ attribute, value }) => ({
          type: "attribute" as const,
          label: value.name,
          url: `/shop/${attribute.slug}/${value.slug}`,
        })),
    ];

    // A popular search and a brand can be the same word; keep the first.
    const seen = new Set<string>();
    const uniqueTerms = terms.filter((term) => {
      const key = term.label.trim().toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    return res.status(200).json({
      status: true,
      message: "Search suggestions retrieved",
      result: {
        query,
        terms: uniqueTerms.slice(0, 8),
        products,
        trending: [],
      },
    });
  } catch (error: any) {
    // Degrade to "no suggestions" rather than surfacing an error in the navbar.
    return res.status(200).json({
      status: false,
      message: "Failed to load suggestions",
      result: { query: "", terms: [], products: [], trending: [] },
      error: error.message,
    });
  }
};
