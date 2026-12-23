import { HttpStatusCode } from "axios";
import { RequestHandler } from "express";
import Coupon from "../AdminModels/CouponModel";
import { IncreaseBrandSerial } from "../Controllers/SettingsController";
import { AddNewHistory } from "../Utils/HistoryUtils";

export const getAllCoupons: RequestHandler = async (req, res) => {
  const { tokenPayload, user } = req.body;
  const { couponType } = req.query;
  const query: any = {};
  // Collaborators only ever get their own coupons.
  if (couponType === "only-me" || user?.role === "collaborator") {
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

/** The commission a coupon pays its owner; the owner must not set it. */
const COMMISSION_FIELDS = [
  "companyDiscountTypeForCollaborator",
  "companyDiscountForCollaborator",
];

export const addNewCoupon: RequestHandler = async (req, res) => {
  const { tokenPayload, user } = req.body;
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
    const couponData = { userDetails: tokenPayload?._id, ...req.body };
    if (user?.role === "collaborator") {
      couponData.userDetails = tokenPayload._id;
      COMMISSION_FIELDS.forEach((field) => delete couponData[field]);
    }
    const newCoupon = new Coupon(couponData);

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

const EDITABLE_COUPON_FIELDS = [
  "couponCode",
  "discountType",
  "discountAmount",
  "minimumOrderAmount",
  "expiryDate",
  "status",
  ...COMMISSION_FIELDS,
];

export const adminUpdateSingleCoupon: RequestHandler = async (req, res) => {
  const { couponId } = req.params;
  const { user } = req.body;
  // The body also carries the auth payload, so only known fields are written.
  const updatedData: Record<string, unknown> = {};
  EDITABLE_COUPON_FIELDS.forEach((field) => {
    if (user?.role === "collaborator" && COMMISSION_FIELDS.includes(field))
      return;
    if (req.body[field] !== undefined) updatedData[field] = req.body[field];
  });

  try {
    if (updatedData.couponCode !== undefined) {
      const sameCode = await Coupon.findOne({
        couponCode: String(updatedData.couponCode),
        _id: { $ne: couponId },
      });
      if (sameCode) {
        return res.status(HttpStatusCode.Conflict).json({
          success: false,
          message: "Another coupon already uses this code",
        });
      }
    }

    // Collaborators only ever see their own coupons, so they edit only those.
    const query: any = { _id: couponId };
    if (user?.role === "collaborator") query.userDetails = user._id;

    const updateCouponRes = await Coupon.findOneAndUpdate(
      query,
      { $set: updatedData },
      { new: true, runValidators: true }
    );

    if (updateCouponRes) {
      return res.status(HttpStatusCode.Ok).json({
        success: true,
        message: "Coupon updated successfully",
      });
    } else {
      return res.status(HttpStatusCode.NotFound).json({
        success: false,
        message: "Coupon not found",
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
  const { tokenPayload, user } = req.body;
  try {
    const query: any = { _id: couponId };
    if (user?.role === "collaborator") query.userDetails = user._id;
    const deletedCoupon = await Coupon.findOne(query);

    if (!deletedCoupon) {
      return res.status(404).json({ message: "Coupon not found" });
    }

    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Delete Coupon",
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
