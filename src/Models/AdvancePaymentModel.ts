const mongoose = require("mongoose");

/**
 * A customer's claim that they paid for an order in advance by mobile banking.
 *
 * Deliberately separate from `PaymentModel`. That table is written by the
 * payment gateway and every row in it is money the gateway has confirmed. A row
 * here is only what a customer typed into a form on the order-success page — it
 * is unverified until an admin opens their bKash/Nagad statement, finds the
 * transaction and confirms it. Mixing the two would make the gateway list
 * untrustworthy.
 *
 * `transactionId` is unique across the collection: one TrxID is one real
 * transfer, so it must not be claimable against two different orders.
 */

export const ADVANCE_PAYMENT_METHODS = ["bkash", "nagad", "bank"] as const;
export const ADVANCE_PAYMENT_STATUSES = [
  "pending",
  "confirmed",
  "rejected",
] as const;

export type AdvancePaymentMethod = (typeof ADVANCE_PAYMENT_METHODS)[number];
export type AdvancePaymentStatus = (typeof ADVANCE_PAYMENT_STATUSES)[number];

const advancePaymentSchema = new mongoose.Schema(
  {
    // The order document. Resolved server-side from the human order id so a
    // customer can never point a payment at an order by internal id.
    order: {
      type: mongoose.Types.ObjectId,
      required: true,
      ref: "Order",
    },
    // The human-readable order id ("GMK-1234"), denormalised so the admin list
    // can search on it without a join.
    orderId: {
      type: String,
      required: true,
      trim: true,
    },
    userId: {
      type: mongoose.Types.ObjectId,
      required: false,
      ref: "Users",
      default: null,
    },
    paymentMethod: {
      type: String,
      required: true,
      enum: ADVANCE_PAYMENT_METHODS,
    },
    /**
     * The account the money was sent *from*, so it can be matched in the
     * statement: a mobile number for bKash/Nagad, a bank account number for an
     * NPSB transfer.
     */
    accountNumber: {
      type: String,
      required: true,
      trim: true,
    },
    transactionId: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
    },
    amount: {
      type: Number,
      required: true,
      min: 1,
    },
    status: {
      type: String,
      required: true,
      enum: ADVANCE_PAYMENT_STATUSES,
      default: "pending",
    },
    // Copied off the order at submit time so the admin table can show who this
    // is without populating, and so it still reads correctly if the order is
    // later edited.
    customerName: {
      type: String,
      required: false,
      default: "",
    },
    customerPhone: {
      type: String,
      required: false,
      default: "",
    },
    reviewedBy: {
      type: mongoose.Types.ObjectId,
      required: false,
      ref: "Users",
      default: null,
    },
    reviewedByName: {
      type: String,
      required: false,
      default: "",
    },
    reviewedAt: {
      type: Date,
      required: false,
      default: null,
    },
    /** Why an admin rejected it, or any note left while confirming. */
    reviewNote: {
      type: String,
      required: false,
      default: "",
    },
    submittedFromIp: {
      type: String,
      required: false,
      default: "",
    },
    /**
     * Mirror of the payment in Retail Pilot, recorded against the order's
     * draft order when an admin confirms it. `posPaymentId` set means it is
     * already there, so confirming again never records it twice.
     */
    posPaymentId: {
      type: String,
      required: false,
      default: null,
    },
    posSyncStatus: {
      type: String,
      required: false,
      enum: ["synced", "failed", "skipped", null],
      default: null,
    },
    /** Why the last attempt failed or was skipped. */
    posSyncMessage: {
      type: String,
      required: false,
      default: "",
    },
    posSyncedAt: {
      type: Date,
      required: false,
      default: null,
    },
  },
  { timestamps: true },
);

advancePaymentSchema.index({ transactionId: 1 }, { unique: true });
advancePaymentSchema.index({ status: 1, createdAt: -1 });
advancePaymentSchema.index({ order: 1 });
advancePaymentSchema.index({ orderId: 1 });
advancePaymentSchema.index({ customerPhone: 1 });

const AdvancePayment = mongoose.model("AdvancePayment", advancePaymentSchema);

export default AdvancePayment;

export interface AdvancePaymentType {
  _id: string;
  order: string;
  orderId: string;
  userId?: string | null;
  paymentMethod: AdvancePaymentMethod;
  accountNumber: string;
  transactionId: string;
  amount: number;
  status: AdvancePaymentStatus;
  customerName?: string;
  customerPhone?: string;
  reviewedBy?: string | null;
  reviewedByName?: string;
  reviewedAt?: Date | null;
  reviewNote?: string;
  submittedFromIp?: string;
  posPaymentId?: string | null;
  posSyncStatus?: "synced" | "failed" | "skipped" | null;
  posSyncMessage?: string;
  posSyncedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}
