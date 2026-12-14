import { RequestHandler } from "express";
import Wishlist from "../Models/WishlistModels";

export const addNewProductInWishlist: RequestHandler = async (req, res) => {
  try {
    const { productId, tokenPayload } = req.body;
    const userId = tokenPayload?._id;
    const isEmailExist = await Wishlist.findOne({
      productId,
      userId,
    });

    if (isEmailExist) {
      return res
        .status(201)
        .json({ message: "Product is already in wishlist" });
    }

    const newWishData = {
      ...req.body,
      userId: userId,
    };

    const newWishlistProduct = new Wishlist(newWishData);

    await newWishlistProduct.save();

    res.status(200).json({
      message: "Product added on wishlist successfully",
      product: newWishlistProduct,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to add in wishlist", error: error.message });
  }
};

export const getWishlistByUserId: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;
  const userId = tokenPayload?._id;

  try {
    const wishlistItems = await Wishlist.find({
      userId,
    }).populate({
      path: "productId",
      select:
        "name price discountPrice mainImageUrl productCategory slug id size deal rating brand isAvailable isPreOrder",
    });

    return res.status(200).json({
      message: "wishlist retrieved successfully",
      results: wishlistItems,
      status: true,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

export const deleteItemFromWishlist: RequestHandler = async (req, res) => {
  const { productId } = req.params;
  const { tokenPayload } = req.body;
  const userId = tokenPayload?._id;

  try {
    await Wishlist.findOneAndDelete({ _id: productId, userId: userId }).exec();

    return res.status(200).json({ message: "item removed successfully" });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};
