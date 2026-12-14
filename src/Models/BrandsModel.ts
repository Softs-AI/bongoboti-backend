const mongoose = require("mongoose");

export interface BrandType {
  imageUrl: string;
  id: number;
  name: string;
  slug: string;
}
const brandSchema = new mongoose.Schema(
  {
    id: {
      type: Number,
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
      required: true,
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
  { timestamps: true }
);

const Brand = mongoose.model("Brand", brandSchema);

export default Brand;
