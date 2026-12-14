const mongoose = require("mongoose");

export interface CategoryType {
  imageUrl: string;
  id: Number;
  name: string;
  slug: string;
}

const categorySchema = new mongoose.Schema(
  {
    id: {
      type: Number,
      required: true,
    },
    productTypeId: {
      type: mongoose.Types.ObjectId,
      required: false,
      ref: "ProductType",
    },
    productType: {
      type: String,
      required: true,
    },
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
    categoryType: {
      type: String,
      enum: ["product", "blog", "reel"],
      required: true,
      default: "product",
    },
  },
  { timestamps: true },
);

const Category = mongoose.model("Category", categorySchema);

export default Category;
