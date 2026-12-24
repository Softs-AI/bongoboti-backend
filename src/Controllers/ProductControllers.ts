import { findClosestBySlug } from "../Utils/ClosestMatch";
import { HttpStatusCode } from "axios";
import { RequestHandler } from "express";
import Product, { SingleProductType } from "../Models/ProductsModel";
import { ProductType } from "../Models/WishlistModels";
import { selectedItems } from "../Utils/commonUtils";
import { logSearchQuery } from "../Utils/SearchQueryLogger";
import { attributeClauses, AttributeDoc, matchingValues } from "../Utils/attributeUtils";
import { getAttributes } from "../Utils/attributeStore";
import { present } from "../Utils/productAttributes";
// import { RedisClient } from "../Utils/RedisConfig";


// Utility function to build regex filter
const regex = (value: string) => new RegExp(`^${value}$`, "i");

/*
 * Slug filters are matched exactly rather than with `regex()`.
 *
 * A case-insensitive regex forces MongoDB to walk every key in the index and
 * then sort the survivors in memory, because an inexact predicate on the
 * leading field cannot supply the sort order — which is what made these
 * listings slow. Slugs are generated lowercase everywhere in this codebase, so
 * an exact match on the lowercased value is the same query in practice.
 *
 * `buildProductFilter` can still produce the old regex form, and
 * `getProductList` falls back to it when the exact match finds nothing, so a
 * legacy row stored with different casing is never lost — it is just one extra
 * query in a case that already returned no results.
 */
type ProductFilterQuery = {
  productCategory?: unknown;
  subCategory?: unknown;
  productType?: unknown;
  brand?: unknown;
  isTopSelling?: unknown;
  isFeatured?: unknown;
  isCombo?: unknown;
  isOnSale?: unknown;
  isAvailable?: unknown;
  isNewArrival?: unknown;
  isBestSeller?: unknown;
};

/** The filters keyed off a slug column, and so eligible for an exact match. */
const SLUG_FILTERS = ["productCategory", "subCategory", "brand"] as const;

const hasSlugFilter = (query: ProductFilterQuery) =>
  SLUG_FILTERS.some((key) => Boolean(query[key]));

const buildProductFilter = (
  query: ProductFilterQuery,
  { exactSlugs, attributes }: { exactSlugs: boolean; attributes: AttributeDoc[] },
) => {
  const {
    productCategory,
    subCategory,
    productType,
    brand,
    isTopSelling,
    isFeatured,
    isCombo,
    isOnSale,
    isAvailable,
    isNewArrival,
    isBestSeller,
  } = query;

  const slug = (value: unknown) =>
    exactSlugs
      ? String(value).trim().toLowerCase()
      : regex(String(value).trim());

  const filter: any = {};

  if (productCategory) filter.categorySlug = slug(productCategory);
  if (subCategory) filter.subCategorySlug = slug(subCategory);
  if (brand) filter.brandSlug = slug(brand);

  // Not a slug column everywhere yet, so it keeps the case-insensitive match.
  if (productType) filter.productType = regex(String(productType));

  if (isTopSelling) filter.isTopSelling = isTopSelling === "true";
  if (isFeatured) filter.isFeatured = isFeatured === "true";
  if (isCombo) filter.isCombo = isCombo === "true";
  if (isOnSale) filter.isOnSale = isOnSale === "true";
  if (isAvailable) filter.isAvailable = isAvailable === "true";
  if (isNewArrival) filter.isNewArrival = isNewArrival === "true";
  if (isBestSeller) filter.isBestSeller = isBestSeller === "true";

  // Attributes are whatever the admin defined; each is its own query key.
  const clauses = attributeClauses(query as Record<string, unknown>, attributes);
  if (clauses.length) filter.$and = clauses;

  return filter;
};

/**
 * `countDocuments({})` scans the collection just to reach a number the catalogue
 * page only uses for pagination; the metadata count is O(1). Anything with an
 * actual filter still has to be counted for real.
 */
const countProducts = (filter: any) =>
  Object.keys(filter).length
    ? Product.countDocuments(filter)
    : Product.estimatedDocumentCount();

export const getProductList: RequestHandler = async (req, res) => {
  try {
    const { size = 40, page = 1 } = req.query;

    const pageNumber = Number(page) || 1;
    const pageSize = Number(size) || 40;
    const skip = (pageNumber - 1) * pageSize;

    // -----------------------------
    // 1. BUILD SORT LOGIC
    // -----------------------------
    // Each branch has a compound index behind it in ProductsModel — keep the
    // two in step, or the sort silently falls back to an in-memory one.
    const { productCategory, brand } = req.query;
    let sortOrder: any = {};

    if (productCategory && brand) {
      sortOrder = {
        isAvailable: -1,
        categoryWiseSerial: 1,
        brandWiseSerial: 1,
        _id: 1, // deterministic tie-breaker
      };
    } else if (productCategory) {
      sortOrder = { isAvailable: -1, categoryWiseSerial: 1, _id: 1 };
    } else if (brand) {
      sortOrder = { isAvailable: -1, brandWiseSerial: 1, _id: 1 };
    } else {
      sortOrder = { isAvailable: -1, productWiseSerial: 1, _id: 1 };
    }

    const attributes = await getAttributes();

    // -----------------------------
    // 2. FETCH COUNT + DATA
    // -----------------------------
    const fetchPage = async (filter: any) => {
      // Independent queries: the count no longer waits on the page of results.
      const [totalCount, productList] = await Promise.all([
        countProducts(filter),
        Product.find(filter)
          .sort(sortOrder)
          .skip(skip)
          .limit(pageSize)
          .select(selectedItems)
          .lean(),
      ]);
      return { totalCount, productList: productList as SingleProductType[] };
    };

    let { totalCount, productList } = await fetchPage(
      buildProductFilter(req.query, { exactSlugs: true, attributes }),
    );

    // Nothing matched the exact slug — retry the old case-insensitive way
    // before giving up, so a legacy row with odd casing still turns up.
    if (!productList.length && hasSlugFilter(req.query)) {
      ({ totalCount, productList } = await fetchPage(
        buildProductFilter(req.query, { exactSlugs: false, attributes }),
      ));
    }

    if (!productList.length) {
      const { subCategory, productType } = req.query;

      const suggestionTerms = [
        productCategory,
        subCategory,
        productType,
        brand,
        ...attributes.map((a) => req.query[a.slug]),
      ]
        .filter(Boolean)
        .map((item) => item!.toString().replace(/-/g, " ").trim())
        .filter((item) => item.length >= 2);

      const areYouLookingFor: SingleProductType[] = suggestionTerms.length
        ? await Product.find({
            $or: suggestionTerms.flatMap((term) => [
              { name: { $regex: term, $options: "i" } },
              { brand: { $regex: term, $options: "i" } },
              { productCategory: { $regex: term, $options: "i" } },
            ]),
          })
            .limit(10)
            .select(selectedItems)
            .lean()
        : [];

      return res.status(200).json({
        status: false,
        message: "No products found. Showing suggestions.",
        count: 0,
        totalNoOfPages: 0,
        currentPage: pageNumber,
        currentSize: 0,
        results: [],
        areYouLookingFor,
      });
    }

    const totalPages = Math.ceil(totalCount / pageSize);

    // -----------------------------
    // 3. RESPONSE
    // -----------------------------
    return res.status(200).json({
      status: true,
      message: "Product list retrieved",
      count: totalCount,
      totalNoOfPages: totalPages,
      currentPage: pageNumber,
      currentSize: productList.length,
      results: productList,
    });
  } catch (error: any) {
    return res.status(500).json({
      status: false,
      message: "Failed to get product list",
      error: error.message,
    });
  }
};

export const getOfferProductList: RequestHandler = async (req, res) => {
  try {
    const {
      size = 20, // Default size to 10 if not specified
      page = 1,
    } = req.query;

    // Calculate the skip value based on the page and size
    const skip = (Number(page) - 1) * Number(size);

    // Construct the filter object based on query parameters
    const filter: any = {};
    //need to create kew
    filter.$expr = {
      $lt: ["$discountPrice", { $ifNull: ["$price", Number.MAX_VALUE] }],
    };

    // Fetch total count of products based on the filter
    const totalCount = await Product.countDocuments(filter);

    // Fetch all products from the database
    const productList: SingleProductType[] = await Product.find(filter)
      .sort({
        productWiseSerial: 1, // Ascending order
        categoryWiseSerial: 1, // Ascending order
        brandWiseSerial: 1, // Ascending order
      })
      .skip(skip)
      .limit(Number(size))
      .select(selectedItems);

    const totalPages = Math.ceil(totalCount / Number(size));

    res.status(200).json({
      status: true,
      message: "product list retrieved",
      results: productList,
      count: totalCount,
      totalNoOfPages: totalPages,
      currentPage: page,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to get product list", error: error.message });
  }
};

export const getHomePageProductList: RequestHandler = async (req, res) => {
  try {
    const { productType, size = 10 } = req.query;

    // Construct the filter object based on query parameters
    const filter: any = {};
    if (productType)
      filter.productType = new RegExp(productType?.toString(), "i");
    filter.showInHome = true;

    /*  const cacheValue = await RedisClient.get(productType?.toString() as string);
    if (cacheValue) {
      const actualData = JSON.parse(cacheValue);
      return res.status(200).json({
        status: true,
        message: "product list retrieved from cache",
        results: actualData.products,
      });
    } */

    // Fetch all products from the database
    const productList: SingleProductType[] = await Product.find(filter)
      .limit(Number(size ?? 10))
      .select(selectedItems);

    /* await RedisClient.set(
      productType?.toString() as string,
      JSON.stringify({
        products: productList,
      })
    ); */

    res.status(200).json({
      status: true,
      message: "Home page product list retrieved",
      results: productList,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to get product list", error: error.message });
  }
};

export const getSingleProductDetailsById: RequestHandler = async (req, res) => {
  const { productId } = req.params;

  try {
    const productDetails = await Product.findOne({
      id: productId,
    })
      .select(`-buyingPrice`)
      .populate({
        path: "linkedProduct",
        select:
          "name price discountPrice mainImageUrl slug id optionIds variants deal rating brand isAvailable isPreOrder",
      })
      .populate({
        path: "relatedProducts",
        select:
          "name price discountPrice mainImageUrl slug id optionIds variants deal rating brand isAvailable isPreOrder",
      });

    if (!productDetails) {
      return res.status(404).json({
        success: false,
        message: "Product Not Found",
      });
    }
    return res.status(HttpStatusCode.Ok).json({
      success: true,
      message: "Product Details retrieve By Order No Successful",
      result: await present(productDetails),
    });
  } catch (error) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Internal server error", error });
  }
};

const populateProductQuery = (query: any) =>
  query
    // Read-only response: skip hydrating a Mongoose document (and its three
    // populated arrays) just to serialise it straight back out.
    .lean()
    .select(`-buyingPrice`)
    .populate({
      path: "linkedProduct",
      select:
        "name price discountPrice mainImageUrl slug id optionIds variants deal rating brand isAvailable isPreOrder",
    })
    .populate({
      path: "relatedProducts",
      select:
        "name price discountPrice mainImageUrl slug id optionIds variants deal rating brand isAvailable isPreOrder",
    })
    .populate({
      path: "variants",
      select:
        "name price discountPrice mainImageUrl slug id optionIds variants deal rating brand isAvailable isPreOrder",
    });

const buildFuzzyTokens = (slug: string): string[] =>
  slug
    .split("-")
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !/^\d+$/.test(t));

const getAreYouLookingFor = async (slug: string) => {
  const tokens = buildFuzzyTokens(slug);
  if (!tokens.length) return [];

  return Product.find({
    $or: tokens.map((t) => ({ name: { $regex: t, $options: "i" } })),
  })
    .select(selectedItems)
    .limit(10)
    .lean();
};

export const getSingleProductDetailsByName: RequestHandler = async (
  req,
  res,
) => {
  const { productName } = req.params;
  try {
    const productDetails = await populateProductQuery(
      Product.findOne({ slug: productName }),
    );

    if (productDetails) {
      return res.status(HttpStatusCode.Ok).json({
        success: true,
        fuzzyMatch: false,
        message: "Product Details retrieve By slug Successful",
        result: await present(productDetails),
      });
    }

    // No product has this exact slug (renamed, old link, typo): return the
    // closest one, preferring items in stock. The storefront redirects to its
    // own slug, so the page never ends on a 404 for a link that merely changed.
    const closest =
      (await findClosestBySlug<any>(Product, productName, {
        filter: { isAvailable: true },
      })) ?? (await findClosestBySlug<any>(Product, productName));
    if (closest?.slug) {
      const similar = await populateProductQuery(
        Product.findOne({ slug: closest.slug }),
      );
      if (similar) {
        return res.status(HttpStatusCode.Ok).json({
          success: true,
          fuzzyMatch: true,
          similar: true,
          requestedSlug: productName,
          message: "Closest product returned",
          result: await present(similar),
        });
      }
    }

    // Nothing close — return areYouLookingFor suggestions
    const areYouLookingFor = await getAreYouLookingFor(productName);

    return res.status(HttpStatusCode.Ok).json({
      success: false,
      result: null,
      areYouLookingFor,
      message: "Product Not Found",
    });
  } catch (error) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Internal server error", error });
  }
};

// change productCategory to categorySlug
export const getRelatedProducts: RequestHandler = async (req, res) => {
  const { productId, productCategory, brand } = req.query;
  try {
    // Neither query depends on the other, so they no longer run back to back.
    // Both are backed by a compound index in ProductsModel covering the filter
    // and the sort together.
    const [relatedProductList, sameBrandProductList]: SingleProductType[][] =
      await Promise.all([
        Product.find({
          productCategory: productCategory,
          _id: { $ne: productId },
          isAvailable: true,
        })
          .sort({
            categoryWiseSerial: 1, // Ascending order
            isAvailable: -1, // Available products first
          })
          .limit(10)
          .select(selectedItems)
          .lean(),

        Product.find({
          brand: brand,
          _id: { $ne: productId },
        })
          .sort({
            brandWiseSerial: 1, // Ascending order
            isAvailable: -1, // Available products first
          })
          .limit(10)
          .select(selectedItems)
          .lean(),
      ]);

    if (!relatedProductList && !sameBrandProductList) {
      return res.status(404).json({
        success: false,
        message: "Related Products Not Found",
      });
    }

    return res.status(HttpStatusCode.Ok).json({
      success: true,
      message: "Related product retrieve Successful",
      result: {
        relatedProducts: relatedProductList,
        sameBrandProducts: sameBrandProductList,
      },
    });
  } catch (error) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Internal server error", error });
  }
};

export const searchProducts: RequestHandler = async (req, res) => {
  try {
    const { query } = req.query;
    if (!query) {
      return res.status(400).json({
        success: false,
        message: "Query parameter 'query' is required for search.",
      });
    }

    // Split the query into words so each word can match independently,
    // in any order and in any of the fields, instead of requiring the
    // whole query to appear as one contiguous substring.
    const escapeRegex = (text: string) =>
      text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const words = String(query)
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map(escapeRegex);

    const attributes = await getAttributes();

    // Construct a filter to search for products by name, brand or attribute value
    const filter: any = {
      $and: words.map((word) => ({
        $or: [
          { name: { $regex: word, $options: "i" } },
          { brand: { $regex: word, $options: "i" } }, // Case-insensitive partial brand match
          { optionIds: { $in: matchingValues(word, attributes).map((m) => m.value._id) } },
        ],
      })),
    };

    // Fetch products that match the filter
    const totalCount = await Product.countDocuments(filter);
    const productList: ProductType[] =
      await Product.find(filter).select(selectedItems);

    // 2. If full query returns results, return them
    if (productList.length) {
      logSearchQuery(req, {
        query: String(query),
        resultCount: totalCount,
        matchType: "exact",
      });
      return res.status(200).json({
        count: totalCount,
        success: true,
        message: "Product search results retrieved",
        results: productList,
      });
    }
    const queryString = (query as string).trim();

    // 3. If no results with full query, split and search for any part match
    const queryTerms = queryString
      .split(/\s+/)
      .map((term) => term.trim())
      .filter((term) => term.length >= 2);

    if (!queryTerms.length) {
      logSearchQuery(req, {
        query: queryString,
        resultCount: 0,
        matchType: "none",
      });
      return res.status(200).json({
        count: 0,
        success: false,
        message: "No products found.",
        results: [],
        areYouLookingFor: [],
      });
    }

    // Search by split query terms
    const splitQueryFilter: any = {
      $or: queryTerms.flatMap((term) => [
        { name: { $regex: term, $options: "i" } },
        { brand: { $regex: term, $options: "i" } },
        { optionIds: { $in: matchingValues(escapeRegex(term), attributes).map((m) => m.value._id) } },
      ]),
      // isAvailable: -1,
      // productWiseSerial: 1,
    };

    const areYouLookingFor: SingleProductType[] = await Product.find(
      splitQueryFilter,
    )
      .limit(40)
      .select(selectedItems)
      .lean();

    logSearchQuery(req, {
      query: queryString,
      resultCount: 0,
      matchType: areYouLookingFor.length ? "suggestion" : "none",
    });

    return res.status(200).json({
      count: 0,
      success: false,
      message: "No exact match found. Showing suggestions.",
      results: [],
      areYouLookingFor,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to search for products",
    });
  }
};
