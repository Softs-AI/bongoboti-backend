const mongoose = require("mongoose");

export interface BannerType {
  imageUrl: string;
  quantity: number;
  userId: string;
}
const bannerSchema = new mongoose.Schema(
  {
    imageUrl: {
      type: String,
      required: true,
    },
    redirectUrl: {
      type: String,
      required: true,
    },
    bannerType: {
      type: String,
      required: false,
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

const Banner = mongoose.model("Banner", bannerSchema);

export default Banner;
