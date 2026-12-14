const mongoose = require("mongoose");

const competitorSchema = new mongoose.Schema(
  {
    url: { type: String, required: true },
    product_url: { type: String, required: false, default: null },
    product_name: { type: String, required: false, default: null },
    price: { type: Number, required: false, default: null },
    currency: { type: String, required: false, default: null },
    is_in_stock: { type: Boolean, required: false, default: null },
  },
  { _id: false },
);

const priceComparisonSchema = new mongoose.Schema(
  {
    productId: {
      type: mongoose.Types.ObjectId,
      required: true,
      ref: "Product",
    },
    productSlug: {
      type: String,
      required: false,
    },
    requestedProductName: {
      type: String,
      required: true,
    },
    requestedProductUrl: {
      type: String,
      required: false,
      default: null,
    },
    product_url: {
      type: String,
      required: false,
      default: null,
    },
    product_name: {
      type: String,
      required: false,
      default: null,
    },
    my_product: {
      type: mongoose.Schema.Types.Mixed,
      required: false,
      default: null,
    },
    my_price: {
      type: Number,
      required: false,
      default: null,
    },
    my_error: {
      type: String,
      required: false,
      default: null,
    },
    competitors: {
      type: [competitorSchema],
      required: true,
      default: [],
    },
    checkedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
  },
  { timestamps: true },
);

priceComparisonSchema.index({ productId: 1, checkedAt: -1 });
priceComparisonSchema.index({ requestedProductName: 1 });
priceComparisonSchema.index({ checkedAt: -1 });
priceComparisonSchema.index({ status: 1 });

const PriceComparison = mongoose.model(
  "PriceComparison",
  priceComparisonSchema,
);

export default PriceComparison;

export interface PriceComparisonCompetitorType {
  url: string;
  product_url?: string | null;
  product_name?: string | null;
  price?: number | null;
  currency?: string | null;
  is_in_stock?: boolean | null;
  error?: string | null;
}

export interface PriceComparisonResponseType {
  product_url?: string | null;
  product_name?: string | null;
  my_product?: unknown;
  my_price?: number | null;
  my_error?: string | null;
  competitors?: PriceComparisonCompetitorType[];
}
