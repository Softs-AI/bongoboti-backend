const mongoose = require("mongoose");

export interface CategoryType {
  imageUrl: string;
  id: Number;
  name: string;
  slug: string;
}

const subCategorySchema = new mongoose.Schema(
  {
    id: {
      type: Number,
      required: true,
    },
    categoryId: {
      type: Number,
      required: true,
    },
    category: {
      type: String,
      required: true,
    },
    categorySlug: {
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
  },
  { timestamps: true }
);

const SubCategory = mongoose.model("SubCategory", subCategorySchema);

export default SubCategory;
