import { HttpStatusCode } from "axios";
import { RequestHandler } from "express";
import Coupon from "../AdminModels/CouponModel";
import { IncreaseBrandSerial } from "../Controllers/SettingsController";
import { AddNewHistory } from "../Utils/HistoryUtils";

export const getAllCoupons: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;
  const { couponType } = req.query;
  const query: any = {};
  // Optionally, if you want to filter orders by coupons created by the logged-in user
  if (tokenPayload?._id && couponType && couponType === "only-me") {
    query.userDetails = tokenPayload?._id;
  }
  try {
    const coupons = await Coupon.find(query).populate({
      path: "userDetails",
      select: "name mobileNumber email role",
    });

    res.status(201).json({
      message: "Coupons retrieved successfully",
      results: coupons,
      type: couponType,
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to get Coupons", error: error.message });
  }
};

export const getSingleCouponDetailsByCode: RequestHandler = async (
  req,
  res
) => {
  const { couponCode } = req.params;
  try {
    const couponDetails = await Coupon.findOne({ couponCode });

    if (!couponDetails) {
      return res.status(201).json({
        success: false,
        message: "Invalid Coupon Code",
      });
    }

    return res.status(HttpStatusCode.Ok).json({
      success: true,
      message: "Coupon Applied Successfully",
      result: couponDetails,
    });
  } catch (error) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Internal server error", error });
  }
};

export const addNewCoupon: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;
  try {
    const isCouponExist = await Coupon.findOne({
      couponCode: req.body.couponCode,
    });

    if (isCouponExist) {
      return res
        .status(201)
        .json({ message: "Coupon is already in list with this id" });
    }

    // Create a new Coupon instance
    const newCoupon = new Coupon({
      userDetails: tokenPayload?._id,
      ...req.body,
    });

    // Save the new Coupon to the database
    await newCoupon.save();
    await IncreaseBrandSerial();

    res.status(201).json({
      message: "Coupon added successfully",
      result: newCoupon,
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to add Coupon", error: error.message });
  }
};

export const adminUpdateSingleCoupon: RequestHandler = async (req, res) => {
  const { couponId } = req.params;
  const updatedData = req.body; // Make sure updatedData is an object containing the fields to update

  try {
    const updateCouponRes = await Coupon.findOneAndUpdate(
      { _id: couponId },
      { $set: updatedData },
      { new: true }
    );

    if (updateCouponRes) {
      return res.status(HttpStatusCode.Ok).json({
        success: true,
        message: "Coupon updated successfully",
      });
    } else {
      return res.status(HttpStatusCode.NotFound).json({
        success: false,
        message: "No Coupon found with the provided Brand ID",
      });
    }
  } catch (error) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Internal server error", error });
  }
};

export const adminDeleteCoupon: RequestHandler = async (req, res) => {
  const { couponId } = req.params;
  const { tokenPayload } = req.body;
  try {
    // Check if the product with the specified ID exists
    const deletedCoupon = await Coupon.findOne({ _id: couponId });

    if (!deletedCoupon) {
      return res.status(404).json({ message: "Coupon not found" });
    }

    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Delete Brand",
      descriptions: `<strong>${deletedCoupon?.couponCode}</strong> Deleted from list`,
    });

    // If the product exists, delete it from the database
    await deletedCoupon.remove();

    res.status(200).json({
      status: true,
      message: "Coupon deleted successfully",
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to delete Coupon", error: error.message });
  }
};
