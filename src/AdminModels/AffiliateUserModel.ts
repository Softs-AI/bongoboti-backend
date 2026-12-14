import mongoose from "mongoose";

const AffiliateUsersSchema = new mongoose.Schema(
  {
    affiliateUser: {
      type: mongoose.Types.ObjectId,
      required: true,
      ref: "Users",
    },
    facebookUrl: {
      type: String,
      required: false,
    },
    instagramUrl: {
      type: String,
      required: false,
    },
    tiktokUrl: {
      type: String,
      required: false,
    },
    youtubeUrl: {
      type: String,
      required: false,
    },
    totalOrderCount: {
      type: Number,
      required: true,
      default: 0,
    },
    totalOrderAmount: {
      type: Number,
      required: true,
      default: 0,
    },
    totalEarning: {
      type: Number,
      required: true,
      default: 0,
    },
    totalPendingEarning: {
      type: Number,
      required: true,
      default: 0,
    },
    totalPendingOrderCount: {
      type: Number,
      required: true,
      default: 0,
    },
    totalPendingOrderAmount: {
      type: Number,
      required: true,
      default: 0,
    },
    totalCancelledOrderCount: {
      type: Number,
      required: true,
      default: 0,
    },
    totalCancelledOrderAmount: {
      type: Number,
      required: true,
      default: 0,
    },
    totalCancelledEarning: {
      type: Number,
      required: true,
      default: 0,
    },
    totalReturnedOrderCount: {
      type: Number,
      required: true,
      default: 0,
    },
    totalReturnedOrderAmount: {
      type: Number,
      required: true,
      default: 0,
    },
    totalReturnedOrderEarning: {
      type: Number,
      required: true,
      default: 0,
    },
    totalDeliveredOrderCount: {
      type: Number,
      required: true,
      default: 0,
    },
    totalDeliveredOrderAmount: {
      type: Number,
      required: true,
      default: 0,
    },
    totalDeliveredEarning: {
      type: Number,
      required: true,
      default: 0,
    },

    totalGivenDiscountToCustomer: {
      type: Number,
      required: true,
      default: 0,
    },
    withdrawAbleAmount: {
      type: Number,
      required: true,
      default: 0,
    },
    paymentRequestedAmount: {
      type: Number,
      required: true,
      default: 0,
    },
    totalPaidAmount: {
      type: Number,
      required: true,
      default: 0,
    },
  },
  { timestamps: true }
);

const AffiliateUsers = mongoose.model("AffiliateUsers", AffiliateUsersSchema);

export default AffiliateUsers;
