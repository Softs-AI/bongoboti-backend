const mongoose = require("mongoose");

const homepageSchema = new mongoose.Schema(
  {
    selectedType: { type: String, required: true },
    name: { type: String, required: true },
    selectedOption: { type: String, required: true, unique: true },
    imageUrl: { type: String, required: false },
    order: {
      type: Number,
      default: 0,
    },
    imageAlt: {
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
    redirectUrl: {
      type: String,
      required: false,
    },
    products: [
      {
        type: mongoose.Types.ObjectId,
        ref: "Product",
        required: true,
      },
    ],
  },
  { timestamps: true },
);

const Homepage = mongoose.model("Homepage", homepageSchema);

export default Homepage;
