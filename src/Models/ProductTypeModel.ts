const mongoose = require("mongoose");

export interface CategoryType {
  imageUrl: string;
  id: Number;
  name: string;
  slug: string;
}

const productTypeSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
    },
    slug: {
      type: String,
      required: true,
    },
    imageUrl: {
      type: String,
      required: false,
    },
    brief: {
      type: String,
      required: false,
    },
    description: {
      type: String,
      required: false,
    },
    banner: {
      type: String,
      required: false,
    },
    imageAlt: {
      type: String,
      required: false,
    },
    // Slugs this page used before a rename: old links redirect here.
    previousSlugs: {
      type: [String],
      default: [],
    },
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
  },
  { timestamps: true },
);

const ProductType = mongoose.model("ProductType", productTypeSchema);

export default ProductType;
