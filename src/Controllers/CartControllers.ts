import { labelsFor } from "../Utils/productAttributes";
import { RequestHandler } from "express";
import Cart from "../Models/CardModel";
import Product from "../Models/ProductsModel";

export const addNewProductInCart: RequestHandler = async (req, res) => {
  try {
    const { productId, tokenPayload } = req.body;
    const userId = tokenPayload?._id;
    const isEmailExist = await Cart.findOne({
      productId,
      userId,
    });

    if (isEmailExist) {
      return res.status(201).json({ message: "Product is already in cart" });
    }

    const newCartData = {
      ...req.body,
      userId: userId,
    };

    const newCartProduct = new Cart(newCartData);

    await newCartProduct.save();

    res.status(200).json({
      message: "Product added on cart successfully",
      product: newCartProduct,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to add in cart", error: error.message });
  }
};

export const getCartByUserId: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;
  const userId = tokenPayload?._id;

  try {
    const cartItems = await Cart.find({
      userId,
    }).populate({
      path: "productId",
      select:
        "name price discountPrice mainImageUrl productCategory slug id optionIds variants deal rating brand isAvailable isPreOrder",
    });

    const labels = await labelsFor(cartItems.map((item: any) => item.productId));

    const newCartData = cartItems.map((element: any) => {
      const productDetails = element?.productId;

      return {
        ...element.toObject(),
        name: productDetails?.name ?? "",
        variantLabel: labels.get(String(productDetails?._id)) ?? "",
        price: productDetails?.price ?? 0,
        discountPrice: productDetails?.discountPrice ?? 0,
        image: productDetails?.mainImageUrl ?? "",
        brand: productDetails?.brand ?? "",
        productCategory: productDetails?.productCategory ?? "",
        isAvailable: productDetails?.isAvailable ?? false,
        isPreOrder: productDetails?.isPreOrder ?? false,
        productId: productDetails?._id,
      };
    });

    return res.status(200).json({
      message: "Cart items retrieved successfully",
      results: newCartData,
      status: true,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

export const deleteItemFromCart: RequestHandler = async (req, res) => {
  const { productId } = req.params;
  const { tokenPayload } = req.body;
  const userId = tokenPayload?._id;

  try {
    await Cart.findOneAndDelete({ _id: productId, userId: userId }).exec();

    return res.status(200).json({ message: "item removed successfully" });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

export const deleteAllFromCart: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;
  const userId = tokenPayload?._id;

  try {
    await Cart.deleteMany({ userId: userId }).exec();

    return res.status(200).json({ message: "Cart Cleared successfully" });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};
