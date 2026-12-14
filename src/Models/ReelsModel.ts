const mongoose = require("mongoose");

export interface BannerType {
  imageUrl: string;
  quantity: number;
  userId: string;
}
const reelSchema = new mongoose.Schema(
  {
    videoUrl: {
      type: String,
      required: true,
    },
    thumbnailUrl: {
      type: String,
      required: false,
    },
    productId: {
      type: mongoose.Types.ObjectId,
      required: true,
      ref: "Product",
    },
    categoryId: {
      type: mongoose.Types.ObjectId,
      required: true,
      ref: "Category",
    },
    imageAlt: {
      type: String,
      required: false,
    },
    order: {
      type: Number,
      default: 0,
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

const Reels = mongoose.model("Reels", reelSchema);

export default Reels;
