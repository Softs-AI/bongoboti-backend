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

const notesSchema = new mongoose.Schema(
  {
    name: { type: String, require: false },

    message: {
      type: String,
      required: false,
    },
  },
  { timestamps: true }
);

const CouponOrderSchema = new mongoose.Schema(
  {
    couponDetails: {
      type: mongoose.Types.ObjectId,
      required: false,
      ref: "Coupon",
    },
    couponCreatorDetails: {
      type: mongoose.Types.ObjectId,
      required: false,
      ref: "Users",
    },
    userDetails: {
      type: mongoose.Types.ObjectId,
      required: false,
      ref: "Users",
    },
    orderDetails: {
      type: mongoose.Types.ObjectId,
      required: false,
      ref: "Order",
    },
    totalOrderAmount: { type: Number, require: false, default: 0 },
    totalProductPrice: { type: Number, require: false, default: 0 },
    generatedProfitOnAffiliate: { type: Number, require: false, default: 0 },
    discount: { type: Number, require: false, default: 0 },
    paymentStatus: {
      type: String,
      required: false,
      default: "un-paid",
    },
    notes: [notesSchema],
  },
  { timestamps: true }
);

const CouponOrder = mongoose.model("CouponOrder", CouponOrderSchema);

export default CouponOrder;
