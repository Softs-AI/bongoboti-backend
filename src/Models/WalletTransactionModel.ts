const mongoose = require("mongoose");

export type WalletTransactionType =
  | "REFERRAL_EARN" // referrer earned points because someone used their code
  | "PURCHASE_EARN" // buyer earned points on their own order
  | "PURCHASE_REVERSAL" // purchase points taken back after the order was cancelled
  | "REDEEM" // points spent as a discount on an order
  | "REDEEM_REFUND" // redeemed points handed back after the order was cancelled
  | "REFERRAL_REVERSAL" // earned points taken back after the order was cancelled
  | "ADMIN_ADJUSTMENT";

const walletTransactionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Types.ObjectId,
      required: true,
      ref: "Users",
    },
    type: { type: String, required: true },
    // Signed: positive adds to the wallet, negative takes from it.
    points: { type: Number, required: true },
    balanceAfter: { type: Number, required: true },
    orderId: { type: String, required: false, default: "" },
    // The other customer involved (the buyer for an earn, the referrer for a
    // redeem on a referred order), for display only.
    relatedUserId: {
      type: mongoose.Types.ObjectId,
      required: false,
      ref: "Users",
      default: null,
    },
    note: { type: String, required: false, default: "" },
  },
  { timestamps: true },
);

walletTransactionSchema.index({ userId: 1, createdAt: -1 });

const WalletTransaction = mongoose.model(
  "WalletTransaction",
  walletTransactionSchema,
);

export default WalletTransaction;
