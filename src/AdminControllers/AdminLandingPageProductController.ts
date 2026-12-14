import { RequestHandler } from "express";
import LandingPageProduct, {
  LATEST_LANDING_DESIGN,
} from "../Models/LandingPageProductModel";
import { HttpStatusCode } from "axios";
import { AddNewHistory } from "../Utils/HistoryUtils";

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The list only needs enough of the product to show a row. */
const LIST_PRODUCT_FIELDS =
  "name id slug mainImageUrl price discountPrice brand size isAvailable";

/** Schema validation (accent colour, ratings) is the admin's to fix: a 400. */
const respondToSaveError = (error: any, res: any, fallback: string) => {
  if (error?.name === "ValidationError") {
    return res.status(HttpStatusCode.BadRequest).json({
      success: false,
      message: Object.values(error.errors ?? {})
        .map((detail: any) => detail.message)
        .join(", "),
    });
  }
  return res
    .status(HttpStatusCode.InternalServerError)
    .json({ success: false, message: fallback, error: error?.message });
};

export const getAdminLandingPageProductList: RequestHandler = async (
  req,
  res,
) => {
  const { id, name, size = 20, page = 1 } = req.query;
  const skip = Math.max(0, (Number(page) - 1) * Number(size));

  // Landing pages have a title and slug, not the product's name/brand fields,
  // so the search box matches those and the product code.
  const filter: any = {};
  const search = (name || id)?.toString().trim();
  if (search) {
    const pattern = new RegExp(escapeRegExp(search), "i");
    filter.$or = [{ title: pattern }, { slug: pattern }, { id: pattern }];
  }

  try {
    const totalCount = await LandingPageProduct.countDocuments(filter);
    const productList = await LandingPageProduct.find(filter)
      .sort({ updatedAt: -1 })
      .skip(skip)
      .limit(Number(size))
      .populate({ path: "productDetails", select: LIST_PRODUCT_FIELDS })
      .select(
        "productDetails id slug title punchLine selectedTheme imageUrl relatedProducts createdAt updatedAt",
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

export const addNewLandingPageProduct: RequestHandler = async (req, res) => {
  const { tokenPayload, ...body } = req.body;
  try {
    const slug = String(body?.slug ?? "").trim();
    if (!slug) {
      return res.status(400).json({ message: "A page link (slug) is required" });
    }

    const isProductExist = await LandingPageProduct.findOne({ slug });
    if (isProductExist) {
      return res
        .status(400)
        .json({ message: "A landing page already uses this link" });
    }

    const newProduct = new LandingPageProduct({
      selectedTheme: LATEST_LANDING_DESIGN,
      ...body,
      slug,
    });
    await newProduct.save();

    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Landing Page Create",
      descriptions: `Created Landing Page <strong>${slug}</strong> for Product Id <strong>${body?.id ?? ""}</strong>`,
    });

    res.status(201).json({
      message: "Landing page created successfully",
      result: newProduct,
      status: true,
    });
  } catch (error: any) {
    return respondToSaveError(error, res, "Failed to create landing page");
  }
};

export const adminUpdateSingleProductOfLandingPage: RequestHandler = async (
  req,
  res,
) => {
  const { productId } = req.params;
  const { tokenPayload, _id, createdAt, updatedAt, __v, ...updatedData } =
    req.body;

  try {
    // Renaming the link must not collide with another page.
    if (updatedData?.slug && updatedData.slug !== productId) {
      const taken = await LandingPageProduct.exists({ slug: updatedData.slug });
      if (taken) {
        return res.status(HttpStatusCode.BadRequest).json({
          success: false,
          message: "A landing page already uses this link",
        });
      }
    }

    const updateProductRes = await LandingPageProduct.findOneAndUpdate(
      { slug: productId },
      { $set: updatedData },
      { new: true, runValidators: true },
    );

    if (updateProductRes) {
      await AddNewHistory({
        userId: tokenPayload?._id,
        title: "Landing Page Update",
        descriptions: `Updated Landing Page <strong>${updateProductRes?.slug}</strong>`,
      });
      return res.status(HttpStatusCode.Ok).json({
        success: true,
        message: "Landing page updated successfully",
        result: updateProductRes,
      });
    }
    return res.status(HttpStatusCode.NotFound).json({
      success: false,
      message: "No landing page found with this link",
    });
  } catch (error) {
    return respondToSaveError(error, res, "Internal server error");
  }
};

export const adminDeleteLandingPage: RequestHandler = async (req, res) => {
  // The route is `/delete/:productId` and carries the page's slug. This used to
  // read `req.params.slug`, which is always undefined — and `findOne({ slug:
  // undefined })` matches the first landing page in the collection.
  const slug = req.params.productId;
  const { tokenPayload } = req.body;
  if (!slug) {
    return res.status(400).json({ message: "Landing page link is required" });
  }
  try {
    const product = await LandingPageProduct.findOne({ slug });

    if (!product) {
      return res.status(404).json({ message: "Landing Page not found" });
    }

    await LandingPageProduct.deleteOne({ _id: product._id });

    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Delete Landing Page",
      descriptions: `Landing page <strong>${product?.title ?? slug}</strong> deleted`,
    });

    res.status(200).json({
      status: true,
      message: "Landing Page deleted successfully",
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to delete product", error: error.message });
  }
};
