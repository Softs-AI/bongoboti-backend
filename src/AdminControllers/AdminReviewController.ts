import { RequestHandler } from "express";
import mongoose from "mongoose";
import Review from "../Models/ReviewsModel";
import Product from "../Models/ProductsModel";
import { verifyToken } from "../Utils/JWT";

/**
 * Saves a review, retrying if its slug was taken between being computed and
 * being written.
 *
 * Two people reviewing the same product at the same moment both read the same
 * "highest so far" and both aim for the same number; the unique index rejects
 * the second. Clearing the slug makes the model's hook recompute it against the
 * set that now includes the winner.
 */
const isDuplicateSlug = (error: any) =>
  error?.code === 11000 && Boolean(error?.keyPattern?.slug);

const saveReviewWithSlug = async (review: any, attempts = 3) => {
  for (let attempt = 1; ; attempt++) {
    try {
      return await review.save();
    } catch (error: any) {
      if (!isDuplicateSlug(error) || attempt >= attempts) throw error;
      review.slug = undefined;
    }
  }
};

export const addNewReview: RequestHandler = async (req, res) => {
  try {
    // The slug is derived from the product, never taken from the request.
    const { slug, ...body } = req.body ?? {};
    const newReview = new Review(body);
    await saveReviewWithSlug(newReview);
    res.status(201).json({
      message: "Review added successfully",
      review: newReview,
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to add review", error: error.message });
  }
};

/**
 * Storefront "Write a review". The reviewer is whoever is signed in (from the
 * bearer token, as the storefront sends on every request) so the review shows
 * on their customer profile; an id in the body is never trusted. Guests can
 * still review, without a reviewer id.
 */
export const addNewReviewFromStorefront: RequestHandler = async (req, res, next) => {
  const body = { ...(req.body ?? {}) };
  delete body.reviewerId;
  try {
    const token = String(req.headers?.authorization ?? "").split("Bearer ")[1];
    if (token) {
      const payload = await verifyToken(token);
      // Admin tokens carry a sessionId; shopper tokens do not.
      if (payload?._id && !payload.sessionId) body.reviewerId = String(payload._id);
    }
  } catch {
    /* expired or invalid token: save as a guest review */
  }
  req.body = body;
  return addNewReview(req, res, next);
};

export const getAllReviews: RequestHandler = async (req, res) => {
  try {
    const { productId, size = 20, page = 1, isApproved } = req.query;
    const skip = (Number(page) - 1) * Number(size);

    const filter: any = {};
    if (productId) filter.productId = productId;
    if (isApproved) filter.isApproved = isApproved;

    const totalCount = await Review.countDocuments(filter);
    const reviews = await Review.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(Number(size))
      .populate("productId", "name mainImageUrl slug");
    res.status(200).json({ success: true, reviews, totalCount, size, page });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to retrieve reviews", error: error.message });
  }
};

export const approveOrRejectReview: RequestHandler = async (req, res) => {
  try {
    const { reviewId } = req.params;
    const { isApproved } = req.body;

    if (typeof isApproved !== "boolean") {
      return res.status(400).json({ message: "Invalid approval status" });
    }

    const updatedReview = await Review.findByIdAndUpdate(
      reviewId,
      { isApproved },
      { new: true }
    );

    if (!updatedReview) {
      return res.status(404).json({ message: "Review not found" });
    }

    // If approved, recalculate the rating and review count for the product
    if (isApproved) {
      const productId = updatedReview.productId;

      const approvedReviews = await Review.find({
        productId,
        isApproved: true,
      });

      const reviewCount = approvedReviews.length;
      const totalRating = approvedReviews.reduce(
        (sum: number, review: any) => sum + review.rating,
        0
      );

      const averageRating = reviewCount > 0 ? totalRating / reviewCount : 0;

      await Product.findByIdAndUpdate(productId, {
        rating: averageRating,
        reviewCount,
      });
    }

    res.status(200).json({
      message: "Review updated successfully",
      review: updatedReview,
    });
  } catch (error: any) {
    res.status(500).json({
      message: "Failed to update review",
      error: error.message,
    });
  }
};

export const deleteReview: RequestHandler = async (req, res) => {
  try {
    const { reviewId } = req.params;

    // Find and delete the review
    const deletedReview = await Review.findByIdAndDelete(reviewId);

    if (!deletedReview) {
      return res
        .status(404)
        .json({ success: false, message: "Review not found" });
    }

    res
      .status(200)
      .json({ success: true, message: "Review deleted successfully" });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to delete review", error: error.message });
  }
};

export const getAllReviewsForClient: RequestHandler = async (req, res) => {
  const { size = 20, page = 1 } = req.query;
  const skip = (Number(page) - 1) * Number(size);
  try {
    const { productId } = req.query;
    const filter: any = { isApproved: true }; // ✅ Only fetch approved reviews

    if (productId && mongoose.Types.ObjectId.isValid(productId as string)) {
      filter.productId = new mongoose.Types.ObjectId(productId as string);
    }

    const totalCount = await Review.countDocuments(filter);

    const reviews = await Review.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(Number(size))
      .populate("productId", "name mainImageUrl slug");

    res.status(200).json({
      success: true,
      message: "reviews retrieved successfully",
      reviews,
      totalCount,
      size,
      page,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to retrieve reviews", error: error.message });
  }
};

/**
 * GET /v1/review/single/:slug
 *
 * Looks up by the review's own slug. An ObjectId is still accepted because
 * every review link published before slugs existed carries one, and those are
 * already indexed by search engines.
 */
export const getSingleReviewDetailsForClient: RequestHandler = async (
  req,
  res,
) => {
  const { slug } = req.params;
  try {
    const identifier = mongoose.Types.ObjectId.isValid(slug)
      ? { $or: [{ slug }, { _id: new mongoose.Types.ObjectId(slug) }] }
      : { slug };

    const review = await Review.findOne({
      ...identifier,
      isApproved: true,
    }).populate("productId");

    // Used to answer 200 with a null result, which left the storefront to blow
    // up dereferencing it instead of rendering its not-found page.
    if (!review) {
      return res.status(404).json({
        success: false,
        message: "Review not found",
        result: null,
      });
    }

    res.status(200).json({
      success: true,
      message: "review details retrieved successfully",
      result: review,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to retrieve reviews", error: error.message });
  }
};
