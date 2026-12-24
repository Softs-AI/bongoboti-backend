import { RequestHandler } from "express";
import LandingPageProduct from "../Models/LandingPageProductModel";
import { HttpStatusCode } from "axios";
import { present } from "../Utils/productAttributes";

/** What a landing page needs to show and order a variant or an add-on. */
const ORDERABLE_PRODUCT_FIELDS =
  "name price discountPrice mainImageUrl slug id optionIds brand productCategory rating reviewCount isAvailable isPreOrder availableQuantity";

export const getLandingPageSingleProductDetailsBySlug: RequestHandler = async (
  req,
  res,
) => {
  const { slug } = req.params;
  try {
    // `select` on the landing page does not reach populated documents, so each
    // populate drops the purchase price itself — this endpoint is public.
    const productDetails = await LandingPageProduct.findOne({
      slug: slug,
    })
      .populate({
        path: "productDetails",
        select: "-buyingPrice",
        populate: { path: "variants", select: ORDERABLE_PRODUCT_FIELDS },
      })
      .populate({ path: "relatedProducts", select: ORDERABLE_PRODUCT_FIELDS })
      .lean();

    if (!productDetails) {
      return res.status(404).json({
        success: false,
        message: "Product Not Found",
      });
    }
    return res.status(HttpStatusCode.Ok).json({
      success: true,
      message: "Product Details retrieve By Order No Successful",
      result: {
        ...productDetails,
        productDetails: productDetails.productDetails
          ? await present(productDetails.productDetails)
          : productDetails.productDetails,
      },
    });
  } catch (error) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Internal server error", error });
  }
};
