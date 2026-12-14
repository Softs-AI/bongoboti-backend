const mongoose = require("mongoose");

export interface ProductType {
  productId: string;
  name: string;
  deal: string;
  rating: number;
  image: string;
  brand: string;
  price: number;
  discountPrice: number;
  userId: string;
}
const wishlistSchema = new mongoose.Schema(
  {
    productId: {
      type: mongoose.Types.ObjectId,
      required: true,
      ref: "Product",
    },
    userId: {
      type: mongoose.Types.ObjectId,
      required: true,
      ref: "Users",
    },
  },
  { timestamps: true }
);

const Wishlist = mongoose.model("Wishlist", wishlistSchema);

export default Wishlist;
