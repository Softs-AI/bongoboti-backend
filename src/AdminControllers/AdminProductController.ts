import { RequestHandler } from "express";
import Product, { SingleProductType } from "../Models/ProductsModel";
import {
  GetProductSerial,
  IncreaseProductSerial,
  resetProductSerial,
} from "../Controllers/SettingsController";
import { HttpStatusCode } from "axios";
// import { RedisClient } from "../Utils/RedisConfig";
import { AddNewHistory } from "../Utils/HistoryUtils";
import {
  changesToHistoryHtml,
  createAdminNotification,
  diffProduct,
  productChangeSeverity,
} from "../Utils/AdminNotifications";
import PriceComparison from "../Models/PriceComparisonModel";
import { syncProductVariants } from "../Utils/VariantUtils";
import {
  queueMetaProductDelete,
  queueMetaProductSync,
} from "../Utils/metaCatalogQueue";

/** Stock bands shared by the product list filter and the overview. */
export const LOW_STOCK_THRESHOLD = 5; // 1–4 units = running low

const STOCK_FILTERS: Record<string, any> = {
  "IN STOCK": { $gte: LOW_STOCK_THRESHOLD },
  "RUNNING LOW": { $lt: LOW_STOCK_THRESHOLD, $gt: 0 },
  "OUT OF STOCK": { $lte: 0 },
};

/** Every product-list filter except stock. */
const buildAdminProductFilter = (query: any) => {
  const {
    id,
    name,
    productCategory,
    productType,
    showInHome,
    occasion,
    brand,
    fabric,
    isTopSelling,
    isFeatured,
    isCombo,
    isOnSale,
    isAvailable,
  } = query;
  const filter: any = {};
  if (id) filter.id = new RegExp(id?.toString(), "i");
  if (name) filter.name = new RegExp(name?.toString(), "i");
  if (productCategory) filter.categorySlug = productCategory;
  if (productType)
    filter.productType = new RegExp(productType?.toString(), "i");
  if (occasion) filter.occasion = new RegExp(occasion?.toString(), "i");
  if (brand) filter.brandSlug = new RegExp(brand?.toString(), "i");
  if (fabric)
    filter.fabric = new RegExp(fabric?.toString(), "i");
  if (isTopSelling) filter.isTopSelling = isTopSelling;
  if (isFeatured) filter.isFeatured = isFeatured;
  if (isCombo) filter.isCombo = isCombo;
  if (isOnSale) filter.isOnSale = isOnSale;
  if (isAvailable) filter.isAvailable = isAvailable;
  if (showInHome) filter.showInHome = showInHome;
  return filter;
};

export const getAdminProductList: RequestHandler = async (req, res) => {
  const {
    stock,
    size = 40, // Default size to 10 if not specified
    page = 1,
  } = req.query;
  // Calculate the skip value based on the page and size
  const skip = (Number(page) - 1) * Number(size);
  // Construct the filter object based on query parameters
  const filter: any = buildAdminProductFilter(req.query);
  if (typeof stock === "string" && STOCK_FILTERS[stock]) {
    filter.availableQuantity = STOCK_FILTERS[stock];
  }
  try {
    // Fetch total count of products based on the filter
    const totalCount = await Product.countDocuments(filter);
    const productList: SingleProductType[] = await Product.find(filter)
      .skip(skip)
      .limit(Number(size))
      .select(
        "-productDescription -ingredients -relatedProducts -images -reviewImages -banglaDescription -howToUse -occasion -fabric -details",
      );

    res.status(200).json({
      status: true,
      message: "product list retrieved successfully",
      results: productList,
      totalCount: totalCount,
      totalPage: Math.ceil(totalCount / Number(size)) || 1,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to get product list", error: error.message });
  }
};

/**
 * Stock overview for the products page, for the current filters (stock
 * itself excluded so every tile keeps its own number).
 */
export const getAdminProductOverview: RequestHandler = async (req, res) => {
  try {
    const filter = buildAdminProductFilter(req.query);
    const [overview] = await Product.aggregate([
      { $match: filter },
      {
        $project: {
          qty: { $ifNull: ["$availableQuantity", 0] },
          buyingPrice: { $ifNull: ["$buyingPrice", 0] },
          discountPrice: { $ifNull: ["$discountPrice", 0] },
          isAvailable: 1,
        },
      },
      {
        $group: {
          _id: null,
          totalProducts: { $sum: 1 },
          inStock: {
            $sum: { $cond: [{ $gte: ["$qty", LOW_STOCK_THRESHOLD] }, 1, 0] },
          },
          lowStock: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $gt: ["$qty", 0] },
                    { $lt: ["$qty", LOW_STOCK_THRESHOLD] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          outOfStock: { $sum: { $cond: [{ $lte: ["$qty", 0] }, 1, 0] } },
          totalUnits: { $sum: { $max: ["$qty", 0] } },
          stockCostValue: {
            $sum: { $multiply: [{ $max: ["$qty", 0] }, "$buyingPrice"] },
          },
          stockSaleValue: {
            $sum: { $multiply: [{ $max: ["$qty", 0] }, "$discountPrice"] },
          },
          unavailable: {
            $sum: { $cond: [{ $eq: ["$isAvailable", false] }, 1, 0] },
          },
        },
      },
    ]);

    res.status(200).json({
      status: true,
      message: "Product overview retrieved successfully",
      result: {
        totalProducts: 0,
        inStock: 0,
        lowStock: 0,
        outOfStock: 0,
        totalUnits: 0,
        stockCostValue: 0,
        stockSaleValue: 0,
        unavailable: 0,
        ...(overview ?? {}),
        _id: undefined,
        lowStockThreshold: LOW_STOCK_THRESHOLD,
      },
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to get product overview", error: error.message });
  }
};

export const getAdminSingleProductDetails: RequestHandler = async (req, res) => {
  const { productId } = req.params;

  try {
    const productDetails = await Product.findOne({
      id: productId,
    })
      .populate({
        path: "linkedProduct",
        select:
          "name price discountPrice mainImageUrl slug id size deal rating brand isAvailable isPreOrder",
      })
      .populate({
        path: "relatedProducts",
        select:
          "name price discountPrice mainImageUrl slug id size deal rating brand isAvailable isPreOrder",
      })
      .populate({
        path: "variants",
        select:
          "name price discountPrice mainImageUrl slug id size deal rating brand isAvailable isPreOrder",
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
      result: productDetails,
    });
  } catch (error) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Internal server error", error });
  }
};

/**
 * A pre-order product is ordered through the Pre-Order button, so normal
 * "Taking Orders" is switched off whenever pre-order is on. Accepts the
 * admin forms' string booleans as well as real ones.
 */
const preOrderOverrides = (body: any) =>
  body?.isPreOrder === true || body?.isPreOrder === "true"
    ? { isPreOrder: true, isAvailable: false }
    : {};

export const addNewProduct: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;
  const initialProductNo = await GetProductSerial();
  try {
    let id = "";
    if (initialProductNo < 10) {
      id = `GMK-P000${initialProductNo}`;
    } else if (initialProductNo < 100) {
      id = `GMK-P00${initialProductNo}`;
    } else if (initialProductNo < 1000) {
      id = `GMK-P0${initialProductNo}`;
    } else {
      id = `GMK-P${initialProductNo}`;
    }

    const isProductExist = await Product.findOne({
      id,
    });

    if (isProductExist) {
      return res
        .status(201)
        .json({ message: "Product is already in list with this id" });
    }

    // "Link both ways" (default on): the chosen variants also get this
    // product (and each other) as variants. Off: only this product lists them.
    const { linkVariantsBothWays, ...productData } = req.body;
    const linkBothWays = linkVariantsBothWays !== false;

    // Create a new product instance
    const newProduct = new Product({
      ...productData,
      ...preOrderOverrides(productData),
      id: id,
    });

    // Save the new product to the database
    await newProduct.save();
    await IncreaseProductSerial();
    const newVariantIds: string[] = Array.isArray(productData.variants)
      ? productData.variants.map((v: any) => v?.toString())
      : [];
    if (linkBothWays && newVariantIds.length) {
      await syncProductVariants(newProduct._id.toString(), newVariantIds, []);
      newVariantIds.forEach(queueMetaProductSync);
    }
    // Meta catalog: sent in the background, never blocks or fails the save.
    queueMetaProductSync(newProduct._id);

    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Added New Product",
      descriptions: `Added New Product named with <strong>${req?.body?.name}</strong>`,
    });

    res.status(201).json({
      message: "Product added successfully",
      result: newProduct,
      status: true,
    });
  } catch (error: any) {
    await resetProductSerial();
    res
      .status(500)
      .json({ message: "Failed to add product", error: error.message });
  }
};

export const adminDeleteProduct: RequestHandler = async (req, res) => {
  const { productId } = req.params;
  const { tokenPayload } = req.body;
  try {
    // Check if the product with the specified ID exists
    const product = await Product.findOne({ id: productId });

    if (!product) {
      return res.status(404).json({ message: "Product not found" });
    }

    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Delete Product",
      descriptions: `<strong>${product?.name}</strong> (${product?.id}) deleted from list. Price ${product?.price}, discount price ${product?.discountPrice}, stock ${product?.availableQuantity}`,
    });
    await createAdminNotification({
      type: "product_deleted",
      severity: "critical",
      title: "Product deleted",
      message: `${req.body.user?.name ?? "An admin"} deleted ${product?.name} (${product?.id}).`,
      entityType: "product",
      entityId: product?.id,
      entityLabel: product?.name,
      actor: req.body.user,
      changes: [],
      meta: {
        sku: product?.sku ?? "",
        brand: product?.brand ?? "",
        category: product?.productCategory ?? "",
        price: product?.price,
        discountPrice: product?.discountPrice,
        availableQuantity: product?.availableQuantity,
        slug: product?.slug,
        mainImageUrl: product?.mainImageUrl ?? "",
      },
    });

    // If the product exists, delete it from the database
    await product.remove();
    queueMetaProductDelete(product.id);

    res.status(200).json({
      status: true,
      message: "Product deleted successfully",
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to delete product", error: error.message });
  }
};

export const adminUpdateSingleProduct: RequestHandler = async (req, res) => {
  const { productId } = req.params;
  const { tokenPayload } = req.body;
  // "Link both ways" (default on) spreads the variant list across the whole
  // group; off changes this product's own variant list only. The auth
  // middleware's fields (tokenPayload, token, user) are not product data.
  const {
    linkVariantsBothWays,
    tokenPayload: _tokenPayload,
    token: _token,
    user: actor,
    ...updatedData
  } = req.body;
  const linkBothWays = linkVariantsBothWays !== false;

  try {
    // The product as it was, for the history diff and for detecting which
    // variants were removed from the group.
    const isVariantUpdate = Array.isArray(updatedData?.variants);
    const previousProduct = await Product.findOne({ id: productId }).lean();
    if (!previousProduct) {
      return res.status(404).json({ message: "Product not found" });
    }

    const updateProductRes = await Product.findOneAndUpdate(
      { id: productId },
      { $set: { ...updatedData, ...preOrderOverrides(updatedData) } },
      { new: true },
    );

    if (updateProductRes) {
      // Variants are bidirectional: propagate this product's variant list
      // across the whole group so every related product references the others.
      // Only run when the variant list actually changed — a price/other-field
      // update that resends the same variants must not touch the group.
      const newVariantIds = isVariantUpdate
        ? updatedData.variants.map((v: any) => v?.toString())
        : [];
      const oldVariantIds = (previousProduct?.variants || []).map((v: any) =>
        v?.toString(),
      );
      const variantsChanged =
        isVariantUpdate &&
        (newVariantIds.length !== oldVariantIds.length ||
          [...newVariantIds].sort().join(",") !==
            [...oldVariantIds].sort().join(","));

      if (variantsChanged && linkBothWays) {
        await syncProductVariants(
          updateProductRes._id.toString(),
          newVariantIds,
          oldVariantIds,
        );
        // The whole group's variant grouping changed: resend every member.
        [...newVariantIds, ...oldVariantIds].forEach(queueMetaProductSync);
      }
      queueMetaProductSync(updateProductRes._id);
      /* await RedisClient.del(updateProductRes?.slug);
      await RedisClient.del(
        updateProductRes?.productType?.toString() as string
      ); */
      const changes = diffProduct(previousProduct, {
        ...updatedData,
        ...preOrderOverrides(updatedData),
      });
      const productLabel = `${updateProductRes?.name ?? previousProduct?.name} (${updateProductRes?.id ?? productId})`;
      await AddNewHistory({
        userId: tokenPayload?._id,
        title: "Update Product",
        descriptions: changesToHistoryHtml(productLabel, changes),
      });
      if (changes.length) {
        const fieldList = changes
          .slice(0, 4)
          .map((change) => change.label)
          .join(", ");
        await createAdminNotification({
          type: "product_updated",
          severity: productChangeSeverity(changes),
          title: "Product updated",
          message: `${actor?.name ?? "An admin"} changed ${fieldList}${
            changes.length > 4 ? ` and ${changes.length - 4} more` : ""
          } on ${updateProductRes?.name}.`,
          entityType: "product",
          entityId: updateProductRes?.id ?? productId,
          entityLabel: updateProductRes?.name,
          link: `/products/edit/${updateProductRes?.id ?? productId}`,
          actor,
          changes,
        });
      }
      const productDetails = await Product.findOne({
        slug: updateProductRes?.slug,
      }).select(`-buyingPrice`);
      /* await RedisClient.set(
        updateProductRes?.slug,
        JSON.stringify(productDetails)
      ); */

      const filter: any = {};
      if (updateProductRes?.productType)
        filter.productType = new RegExp(
          updateProductRes?.productType?.toString(),
          "i",
        );
      filter.showInHome = true;

      // Fetch all products from the database
      const productList: SingleProductType[] = await Product.find(filter).limit(
        Number(10),
      );

      /* await RedisClient.set(
        updateProductRes?.productType?.toString() as string,
        JSON.stringify({
          products: filteredList,
        })
      ); */

      return res.status(HttpStatusCode.Ok).json({
        success: true,
        message: "Product updated successfully",
        result: productDetails,
      });
    } else {
      return res.status(HttpStatusCode.NotFound).json({
        success: false,
        message: "No product found with the provided product ID",
      });
    }
  } catch (error) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Internal server error", error });
  }
};
export const adminBulkUpdateProductSerial: RequestHandler = async (
  req,
  res,
) => {
  const { tokenPayload, updateType, products, updateName } = req.body;

  try {
    if (updateType !== "brand" && updateType !== "category") {
      return res.status(HttpStatusCode.BadRequest).json({
        success: false,
        message: "updateType must be either 'brand' or 'category'",
      });
    }

    if (!Array.isArray(products) || products.length === 0) {
      return res.status(HttpStatusCode.BadRequest).json({
        success: false,
        message: "products must be a non-empty array",
      });
    }

    const serialField =
      updateType === "brand" ? "brandWiseSerial" : "categoryWiseSerial";

    const bulkOperations = products
      .filter(
        (item: any) =>
          item?.productId && typeof item?.[serialField] === "number",
      )
      .map((item: any) => ({
        updateOne: {
          filter: { id: item.productId },
          update: { $set: { [serialField]: item[serialField] } },
        },
      }));

    if (bulkOperations.length === 0) {
      return res.status(HttpStatusCode.BadRequest).json({
        success: false,
        message: `Each product must contain productId and a numeric ${serialField}`,
      });
    }

    const bulkWriteRes = await Product.bulkWrite(bulkOperations);

    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Bulk Update Product Serial",
      descriptions: `<strong>${bulkWriteRes.modifiedCount}</strong> products of <strong>${updateName}</strong>  ${serialField} updated`,
    });

    return res.status(HttpStatusCode.Ok).json({
      success: true,
      message: `${serialField} updated successfully`,
      result: {
        matchedCount: bulkWriteRes.matchedCount,
        modifiedCount: bulkWriteRes.modifiedCount,
      },
    });
  } catch (error) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Internal server error", error });
  }
};

/* export const adminUpdateAllProduct: RequestHandler = async (req, res) => {
  const { productId } = req.params;

  try {
    const productsList = await Product.find();

    const ppp = [];

    for (const product of productsList) {
      const newSlug = product?.slug.replaceAll("--", "-").toLowerCase();
      console.log(newSlug);

      const singleProduct: ProductType = await Product.findOneAndUpdate(
        { id: product.id },
        {
          $set: {
            slug: newSlug,
          },
        },
        { new: true }
      );
      const cacheValue = await RedisClient.get(product.slug);
      if (cacheValue) {
        const actualData = JSON.parse(cacheValue);
        ppp.push({
          data: actualData,
          message: "loaded from cache",
        });
      }
      const productDetails = await Product.findOne({
        slug: product.slug,
      }).select(`-buyingPrice`);

      if (!productDetails) {
        return res.status(404).json({
          success: false,
          message: "Product Not Found",
        });
      }

      await RedisClient.set(product.slug, JSON.stringify(productDetails));

      ppp.push(productDetails);
    }

    return res.status(HttpStatusCode.Ok).json({
      success: false,
      message: "No product found with the provided product ID",
      result: ppp,
    });
  } catch (error) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Internal server error", error });
  }
}; */

export const getAdminProductListForExport: RequestHandler = async (req, res) => {
  const {
    id,
    name,
    productCategory,
    productType,
    showInHome,
    occasion,
    brand,
    fabric,
    isTopSelling,
    isFeatured,
    isCombo,
    isOnSale,
    isAvailable,
    stock,
    size = 20, // Default size to 10 if not specified
    page = 1,
  } = req.query;
  // Calculate the skip value based on the page and size
  const skip = (Number(page) - 1) * Number(size);
  // Construct the filter object based on query parameters
  const filter: any = {};
  if (id) filter.id = new RegExp(id?.toString(), "i");
  if (name) filter.name = new RegExp(name?.toString(), "i");
  if (productCategory)
    filter.categorySlug = new RegExp(productCategory?.toString(), "i");
  if (productType)
    filter.productType = new RegExp(productType?.toString(), "i");
  if (occasion) filter.occasion = new RegExp(occasion?.toString(), "i");
  if (brand) filter.brandSlug = new RegExp(brand?.toString(), "i");
  if (fabric)
    filter.fabric = new RegExp(fabric?.toString(), "i");
  if (isTopSelling) filter.isTopSelling = isTopSelling;
  if (isFeatured) filter.isFeatured = isFeatured;
  if (isCombo) filter.isCombo = isCombo;
  if (isOnSale) filter.isOnSale = isOnSale;
  if (isAvailable) filter.isAvailable = isAvailable;
  if (showInHome) filter.showInHome = showInHome;
  if (stock) {
    if (stock === "IN STOCK") {
      filter.availableQuantity = { $gte: 5 }; // Items with availableQuantity greater than or equal to 5
    } else if (stock === "RUNNING LOW") {
      filter.availableQuantity = { $lt: 5, $gt: 0 }; // Items with availableQuantity less than 5
    } else if (stock === "OUT OF STOCK") {
      filter.availableQuantity = { $lte: 0 }; // Items with availableQuantity less than 5
    }
  }
  try {
    // Fetch total count of products based on the filter
    const totalCount = await Product.countDocuments(filter);
    const productList: SingleProductType[] = await Product.find(filter)
      .skip(skip)
      .limit(Number(size))
      .select(
        `id name buyingPrice price discountPrice mainImageUrl brand productCategory subCategory`,
      );

    res.status(200).json({
      status: true,
      message: "product list retrieved successfully",
      results: productList,
      totalCount: totalCount,
      totalPage: Math.ceil(totalCount / Number(size)) || 1,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to get product list", error: error.message });
  }
};
export const getAdminProductComparisonReport: RequestHandler = async (
  req,
  res,
) => {
  try {
    // Fetch total count of products based on the filter
    const totalCount = await PriceComparison.countDocuments();
    const productList: SingleProductType[] = await PriceComparison.find();
    // .skip(skip)
    // .limit(Number(size))

    res.status(200).json({
      status: true,
      message: "product list retrieved successfully",
      results: productList,
      totalCount: totalCount,
      // totalPage: Math.ceil(totalCount / Number(size)) || 1,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to get product list", error: error.message });
  }
};
