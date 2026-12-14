const mongoose = require("mongoose");

export interface FirebaseTokenType {
  createdAt: Date;
  updatedAt: Date;
  name: string;
}
const originSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true },
    // title is display text only, so it is NOT unique (a unique title made a second
    // region without a title fail with "title: null" duplicate key errors).
    title: { type: String, required: false },
    slug: { type: String, required: false, unique: true, sparse: true },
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
