import { labelsFor } from "../Utils/productAttributes";
import { RequestHandler } from "express";
import Checkout from "../Models/CheckoutModel";

export const addNewProductInCheckout: RequestHandler = async (req, res) => {
  try {
    const { tokenPayload } = req.body;
    const userId = tokenPayload?._id;

    const isCheckoutExist = await Checkout.findOne({
      userId,
    });

    if (isCheckoutExist) {
      // Delete the existing checkout entry
      await Checkout.findOneAndDelete({
        userId,
      });

      // Create a new checkout entry with new data
      const newCheckoutData = {
        ...req.body,
        userId: userId,
      };

      const newCheckoutProduct = new Checkout(newCheckoutData);
      await newCheckoutProduct.save();

      return res.status(200).json({
        message: "Product added to new checkout successfully",
        result: newCheckoutProduct,
        status: true,
      });
    }

    const newCheckoutData = {
      ...req.body,
      userId: userId,
    };

    const newCheckoutProduct = new Checkout(newCheckoutData);
    await newCheckoutProduct.save();

    res.status(200).json({
      message: "Product added on checkout successfully",
      result: newCheckoutProduct,
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to add in checkout", error: error.message });
  }
};

export const getCheckoutListByUserId: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;
  const userId = tokenPayload?._id;

  try {
    const checkoutItems = await Checkout.findOne({
      userId,
    }).populate({
      path: "products.productDetails",
      model: "Product",
      select:
        "name price discountPrice mainImageUrl productCategory slug _id optionIds variants deal rating brand isAvailable isPreOrder",
    });

    if (!checkoutItems) {
      return res.status(404).json({ message: "No checkout items found" });
    }

    const labels = await labelsFor(checkoutItems.products.map((item: any) => item.productDetails));

    const formattedProducts = checkoutItems.products.map((item: any) => {
      const product = item.productDetails;

      return {
        productId: product?._id?.toString() ?? "",
        name: product?.name ?? "",
        brand: product?.brand ?? "",
        variantLabel: labels.get(String(product?._id)) ?? "",
        image: product?.mainImageUrl ?? "",
        price: product?.price ?? 0,
        discountPrice: product?.discountPrice ?? 0,
        quantity: item?.quantity ?? 1,
        productCategory: product?.productCategory ?? "",
      };
    });

    return res.status(200).json({
      message: "checkout list retrieved successfully",
      result: {
        products: formattedProducts,
        userId: checkoutItems.userId.toString(),
      },
      status: true,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};
