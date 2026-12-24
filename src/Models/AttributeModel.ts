import mongoose from "mongoose";

const valueSchema = new mongoose.Schema({
  name: { type: String, required: true },
  slug: { type: String, required: true },
  // Slugs this value used before a rename: old links redirect from them.
  previousSlugs: { type: [String], default: [] },
  imageUrl: String,
  brief: String,
  description: String,
  metaTitle: String,
  metaDescription: String,
  keywords: String,
  sortOrder: { type: Number, default: 0 },
});

const attributeSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    slug: { type: String, required: true, unique: true },
    previousSlugs: { type: [String], default: [] },
    sortOrder: { type: Number, default: 0 },
    showInFilters: { type: Boolean, default: true },
    showInMenu: { type: Boolean, default: false },
    showOnHome: { type: Boolean, default: false },
    values: { type: [valueSchema], default: [] },
  },
  { timestamps: true },
);

export default mongoose.model("Attribute", attributeSchema);
