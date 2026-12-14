const mongoose = require("mongoose");

/**
 * Blog post.
 *
 * Visibility: only `status: "published"` posts whose `publishedAt` has passed
 * are public (a future `publishedAt` = scheduled). Posts saved before the
 * status field existed have no status and count as published.
 *
 * Derived on save (Utils/BlogUtils): wordCount, readingTime, contentUpdatedAt.
 * `contentUpdatedAt` is the real "last modified" date for search engines;
 * `updatedAt` also moves on view counts and other housekeeping.
 */

export type BlogStatus = "draft" | "published";

export interface BlogType {
  productId: string;
  quantity: number;
  userId: string;
}

const descriptionsSchema = new mongoose.Schema({
  content: { type: String, required: false },
  image: { type: String, required: false },
  imageAlt: { type: String, required: false, default: "" },
  imageCaption: { type: String, required: false, default: "" },
});

const faqSchema = new mongoose.Schema(
  {
    question: { type: String, required: true },
    answer: { type: String, required: true },
  },
  { _id: false },
);

const blogSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    slug: { type: String, required: true, index: true },
    // Old slugs, so links to a renamed post still resolve (301).
    previousSlugs: { type: [String], default: [], index: true },
    title: { type: String, required: true },
    // Optional subtitle shown under the title on the article page.
    subtitle: { type: String, default: "" },
    category: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Category",
      required: true,
    },
    tags: { type: [String], default: [], index: true },
    created_by: { type: String, required: true },
    // Short summary for cards, the article lede and the meta description fallback.
    brief: { type: String, required: true },
    image: { type: String, required: true },
    imageAlt: { type: String, required: false },
    metaTitle: { type: String, required: false },
    metaDescription: { type: String, required: false },
    keywords: { type: String, required: false },
    // SEO extras.
    canonicalUrl: { type: String, default: "" },
    noIndex: { type: Boolean, default: false },
    descriptions: [descriptionsSchema],
    faqs: { type: [faqSchema], default: [] },
    // Key points shown in a box at the top of the article.
    keyTakeaways: { type: [String], default: [] },

    authorDetails: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Users",
      required: true,
    },
    // Expert who fact-checked the post (E-E-A-T for product advice).
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Users",
      default: null,
    },
    // Products the post talks about: "Shop this article".
    relatedProducts: [
      { type: mongoose.Schema.Types.ObjectId, ref: "Product" },
    ],

    status: {
      type: String,
      enum: ["draft", "published"],
      default: "published",
      index: true,
    },
    publishedAt: { type: Date, default: null, index: true },
    contentUpdatedAt: { type: Date, default: null },
    isFeatured: { type: Boolean, default: false, index: true },

    wordCount: { type: Number, default: 0 },
    readingTime: { type: Number, default: 1 }, // minutes
    views: { type: Number, default: 0 },
  },
  { timestamps: true },
);

blogSchema.index({ status: 1, publishedAt: -1 });
blogSchema.index({ title: "text", brief: "text", tags: "text", keywords: "text" });

const Blog = mongoose.model("Blog", blogSchema);

export default Blog;
