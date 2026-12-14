const mongoose = require("mongoose");

export interface CouponType {
  imageUrl: string;
  discountAmount: Number;
  couponCode: string;
  expiryDate: string;
}

export enum DiscountType {
  FIXED = "FIXED",
  PERCENTAGE = "PERCENTAGE",
}

const CouponSchema = new mongoose.Schema(
  {
    userDetails: {
      type: mongoose.Types.ObjectId,
      required: true,
      ref: "Users",
    },
    discountType: {
      type: String,
      enum: Object.values(DiscountType),
      required: true,
    },
    discountAmount: {
      type: Number,
      required: true,
    },
    minimumOrderAmount: {
      type: Number,
      required: true,
    },
    couponCode: {
      type: String,
      required: true,
    },
    companyDiscountTypeForCollaborator: {
      type: String,
      enum: Object.values(DiscountType),
      required: true,
      default: "PERCENTAGE",
    },
    companyDiscountForCollaborator: {
      type: Number,
      required: true,
      default: 15,
    },
    expiryDate: {
      type: Date,
      required: true,
    },
    status: {
      type: String,
      required: true,
      default: "pending",
    },
    // if possible add order count and amount with it
  },
  { timestamps: true }
);

const Coupon = mongoose.model("Coupon", CouponSchema);

export default Coupon;
