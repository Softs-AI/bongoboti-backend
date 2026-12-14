const mongoose = require("mongoose");
import Product from "./ProductsModel";
import { buildReviewSlug, nextReviewIndex } from "../Utils/reviewSlug";

const reviewSchema = new mongoose.Schema(
  {
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      required: true,
    },
    /**
     * Public URL for this one review: `<product-slug>-review-<n>`, numbered per
     * product from 1. Assigned by the hook below rather than by the caller, so
     * every creation path gets one.
     *
     * `sparse`, because reviews written before slugs existed have no value and
     * a plain unique index would allow only one of them. Run
     * `backfillReviewSlugs` to fill those in.
     */
    slug: {
      type: String,
      required: false,
      trim: true,
      unique: true,
      sparse: true,
    },
    reviewerId: { type: String, required: false },
    reviewerName: { type: String, required: true },
    reviewerEmail: { type: String, required: false },
    reviewMessage: { type: String, required: true },
    reviewImage: { type: String, required: false },
    isApproved: { type: Boolean, required: true, default: false },
    rating: { type: Number, required: true },
  },
  { timestamps: true }
);

/**
 * Issues the slug on the way in.
 *
 * Reads the numbers already handed out for this product and takes the next one.
 * Two reviews submitted at the same moment can still both land on it — the
 * unique index rejects the loser, and `saveReviewWithSlug` clears the slug and
 * retries, which re-runs this hook against the now-updated set.
 */
reviewSchema.pre("validate", async function (this: any) {
  if (!this.isNew || this.slug || !this.productId) return;

  const product = await Product.findById(this.productId).select("slug").lean();
  if (!product?.slug) return; // Leave it unslugged rather than block the review.

  const siblings = await mongoose
    .model("Review")
    .find({ productId: this.productId })
    .select("slug")
    .lean();

  this.slug = buildReviewSlug(
    product.slug,
    nextReviewIndex(
      siblings.map((review: any) => review.slug),
      product.slug
    )
  );
});

reviewSchema.index({ productId: 1, createdAt: -1 });

const Review = mongoose.model("Review", reviewSchema);

export default Review;
