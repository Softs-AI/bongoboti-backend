const mongoose = require("mongoose");

export interface Occasion {
  imageUrl: string;
  id: Number;
  name: string;
  slug: string;
}

const occasionSchema = new mongoose.Schema(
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

const Occasion = mongoose.model("Occasion", occasionSchema);

export default Occasion;
