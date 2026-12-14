import mongoose from "mongoose";

const affiliatePaymentNotesSchema = new mongoose.Schema(
  {
    name: { type: String, required: false },
    message: { type: String, required: false },
  },
  { timestamps: true }
);

export enum AffiliatePaymentStatus {
  PENDING = "PENDING",
  APPROVED = "APPROVED",
  REJECTED = "REJECTED",
  PAID = "PAID",
}

const AffiliatePaymentSchema = new mongoose.Schema(
  {
    affiliateUser: {
      type: mongoose.Types.ObjectId,
      required: true,
      ref: "Users",
    },
    resolvedBy: {
      type: mongoose.Types.ObjectId,
      required: false,
      ref: "Users",
    },
    couponOrders: [
      {
        type: mongoose.Types.ObjectId,
        ref: "CouponOrder",
        required: true,
      },
    ],
    transactionId: {
      type: String,
      required: false,
    },
    paymentProofUrl: {
      type: String, // Assuming URL to image or document proof
      required: false,
    },
    amount: {
      type: Number,
      required: true,
    },
    status: {
      type: String,
      enum: Object.values(AffiliatePaymentStatus),
      default: AffiliatePaymentStatus.PENDING,
      required: true,
    },
    notes: [affiliatePaymentNotesSchema],
  },
  { timestamps: true }
);

const AffiliatePayment = mongoose.model(
  "AffiliatePayment",
  AffiliatePaymentSchema
);

export default AffiliatePayment;
