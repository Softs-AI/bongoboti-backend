const mongoose = require("mongoose");

export interface FirebaseTokenType {
  createdAt: Date;
  updatedAt: Date;
  name: string;
}
const originSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true },
    title: { type: String, required: false, unique: true },
    slug: { type: String, required: false, unique: true },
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
    imageAlt: {
      type: String,
      required: false,
    },
  },
  { timestamps: true },
);

const Origin = mongoose.model("Origin", originSchema);

export default Origin;
