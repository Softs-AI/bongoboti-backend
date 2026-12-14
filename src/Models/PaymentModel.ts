const mongoose = require("mongoose");

export interface CartType {
  productId: string;
  quantity: number;
  userId: string;
}
const paymentSchema = new mongoose.Schema(
  {
    orderId: {
      type: mongoose.Types.ObjectId,
      required: true,
      ref: "Order",
    },
    transactionId: {
      type: String,
      required: false,
      default: "",
    },
    amount: {
      type: Number,
      required: true,
    },
    status: {
      type: String,
      required: true,
    },
    paymentId: {
      type: String,
      required: true,
    },
    mobileNumber: {
      type: String,
      required: false,
    },
    userId: {
      type: mongoose.Types.ObjectId,
      required: true,
      ref: "Users",
    },
  },
  { timestamps: true }
);

const Payment = mongoose.model("Payment", paymentSchema);

export default Payment;
