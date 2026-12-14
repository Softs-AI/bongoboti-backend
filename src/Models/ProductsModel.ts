const mongoose = require("mongoose");

export interface SingleProductType {
  _id: string;
  id: string;
  slug: string;
  name: string;
  size: string;
  buyingPrice: number;
  price: number;
  discountPrice: number;
  mainImageUrl: string;
  video: string;
  images: string[];
  brand: string;
  brandSlug: string;
  brandId: number;
  productCategory: string;
  categorySlug: string;
  categoryId: number;
  subCategory: string;
  subCategorySlug: string;
  subCategoryId: number;
  ingredients: string;
  occasion: string;
  fabric: string;
  productType: string;
  isFeatured: boolean;
  isTopSelling: boolean;
  isCombo: boolean;
  isOnSale: boolean;
  details: string;
  howToUse: string;
  productDescription: string;
  isAvailable: boolean;
  isPreOrder?: boolean;
  rating: number;
  showInHome: boolean;
  availableQuantity: number;
  totalSold: number;
  reviewCount: number;
  /* reviews?: {
    id: string;
    reviewerId: string;
    reviewerName: string;
    reviewerEmail: string;
    reviewMessage: string;
    reviewImage: string;
    rating: number;
  }[]; */
}
const faqSchema = new mongoose.Schema({
  question: { type: String, required: false },
  answer: { type: String, required: false },
});

const productSchema = new mongoose.Schema(
  {
    id: { type: String, required: false },
    sku: { type: String, required: false },
    posProductId: { type: String, required: false },
    productWiseSerial: { type: Number, required: false, default: 1 },
    categoryWiseSerial: { type: Number, required: false, default: 1 },
    brandWiseSerial: { type: Number, required: false, default: 1 },
    slug: { type: String, required: true },
    name: { type: String, required: true },
    size: { type: String, required: false, default: "Free size" },
    buyingPrice: { type: Number, required: true },
    price: { type: Number, required: true },
    discountPrice: { type: Number, required: true },
    mainImageUrl: { type: String, required: true },
    video: { type: String, required: false },
    images: { type: [String], required: true },
    reviewImages: { type: [String], required: false },
    brand: { type: String, required: true },
    brandSlug: { type: String, required: true },
    brandId: { type: Number, required: true },
    productCategory: { type: String, required: true },
    categorySlug: { type: String, required: true },
    categoryId: { type: Number, required: true },
    subCategory: { type: String, required: false },
    subCategorySlug: { type: String, required: false },
    subCategoryId: { type: Number, required: false },
    ingredients: { type: String, required: false, default: "" },
    occasion: { type: [String], required: false },
    fabric: { type: [String], required: false },
    productType: { type: String, required: true },
    origin: { type: String, required: false, default: "" },
    totalSold: { type: Number, required: true, default: 0 },
    isFeatured: { type: Boolean, required: true },
    isTopSelling: { type: Boolean, required: true },
    isCombo: { type: Boolean, required: true },
    isOnSale: { type: Boolean, required: true },
    isNewArrival: { type: Boolean, required: false, default: false },
    isBestSeller: { type: Boolean, required: false, default: false },
    isAvailableInLandingPage: { type: Boolean, required: true, default: false },
    details: {
      type: String,
      required: true,
    },
    productDescription: {
      type: String,
      required: true,
    },
    howToUse: {
      type: String,
      required: false,
      default: "",
    },
    banglaDescription: {
      type: String,
      required: false,
    },
    availableQuantity: { type: Number, required: true, default: 0 },
    isAvailable: { type: Boolean, required: true },
    // Pre-order: customers order now, it ships when stock arrives. Mutually
    // exclusive with `isAvailable` ("Taking Orders") — the admin saves force
    // that off while this is on.
    isPreOrder: { type: Boolean, required: false, default: false },
    rating: { type: Number, required: true, default: 0 },
    reviewCount: { type: Number, required: true, default: 0 },
    showInHome: { type: Boolean, required: true, default: false },
    linkedProduct: {
      type: mongoose.Types.ObjectId,
      required: false,
      ref: "Product",
    },
    relatedProducts: [
      {
        type: mongoose.Types.ObjectId,
        required: false,
        ref: "Product",
      },
    ],
    variants: [
      {
        type: mongoose.Types.ObjectId,
        required: false,
        ref: "Product",
      },
    ],
    faqs: { type: [faqSchema], required: false },
    metaTitle: {
      type: String,
      required: false,
    },
    metaDescription: {
      type: String,
      required: false,
    },
    keywords: {
      type: String,
      required: false,
    },
    mainImageAlt: {
      type: String,
      required: false,
    },
    imageOneAlt: {
      type: String,
      required: false,
    },
    imageTwoAlt: {
      type: String,
      required: false,
    },
    imageThreeAlt: {
      type: String,
      required: false,
    },
  },
  { timestamps: true },
);

/*
|------------------------------------------------------------------------------
| Indexes
|------------------------------------------------------------------------------
| The listing endpoints all filter on a slug and then sort, so each one needs a
| compound index covering *both*. With only the single-field indexes that used
| to be here, MongoDB could narrow the set but then had to sort it in memory on
| every request — the dominant cost on a large catalogue, and a hard failure
| once a sort exceeds the 32 MB limit.
|
| Each index below is named after the query it serves. The single-field indexes
| on brand / brandSlug / categorySlug / productCategory are gone because each is
| a prefix of a compound index here, so those lookups are still covered.
| Note: dropping a declaration does not drop the index already in the database —
| see the note in the PR/commit for the one-off `dropIndex` calls.
*/

// Single-product lookups.
productSchema.index({ name: 1 });
productSchema.index({ slug: 1 });

// getProductList — no category or brand filter (the default catalogue page).
productSchema.index({ isAvailable: -1, productWiseSerial: 1, _id: 1 });

// getProductList — filtered by category (also serves the category+brand case,
// where brandSlug is left as a residual filter).
productSchema.index({
  categorySlug: 1,
  isAvailable: -1,
  categoryWiseSerial: 1,
  _id: 1,
});

// getProductList — filtered by brand.
productSchema.index({
  brandSlug: 1,
  isAvailable: -1,
  brandWiseSerial: 1,
  _id: 1,
});

// getRelatedProducts — same category, available only.
productSchema.index({ productCategory: 1, isAvailable: 1, categoryWiseSerial: 1 });

// getRelatedProducts — same brand.
productSchema.index({ brand: 1, brandWiseSerial: 1 });

const Product = mongoose.model("Product", productSchema);

export default Product;
