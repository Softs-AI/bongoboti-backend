const mongoose = require("mongoose");

const notesSchema = new mongoose.Schema({
  name: { type: String, require: false },
  time: {
    type: Date,
    required: false,
  },
  message: {
    type: String,
    required: false,
  },
});

const incompleteOrderSchema = new mongoose.Schema(
  {
    sessionId: {
      type: String,
      required: true,
    },
    name: {
      type: String,
      required: true,
    },
    phoneNumber: {
      type: String,
      required: true,
    },
    deliveryAddress: {
      type: String,
      required: false,
    },
    status: {
      type: String,
      required: false,
    },
    userIpAddress: {
      type: String,
      required: false,
    },
    notes: [notesSchema],
    /** With delivery. Only on Messenger drafts, once it is known where they go. */
    totalAmount: { type: Number, required: false },
    /** When the customer was asked whether the address is in Dhaka. */
    placeAskedAt: { type: Date, required: false },
    /** The order (its fingerprint) that the customer was asked to confirm in Messenger. */
    chatAskedFor: { type: String, required: false },
    /** The automatic call that asks the customer to confirm; see src/calls. */
    /** When the customer asked to be called. */
    callAt: { type: Date },
    confirmationCall: {
      ref: { type: String },
      status: { type: String },
      reason: { type: String },
      attempts: { type: Number },
      auto: { type: Boolean },
      fingerprint: { type: String },
      /** When the customer picked up. */
      answeredAt: { type: Date },
      at: { type: Date },
    },
    products: [
      {
        productDetails: {
          type: mongoose.Types.ObjectId,
          ref: "Product",
          required: true,
        },
        quantity: {
          type: Number,
          required: true,
          min: 1,
        },
      },
    ],
  },
  { timestamps: true }
);

const IncompleteOrders = mongoose.model(
  "IncompleteOrders",
  incompleteOrderSchema
);

export default IncompleteOrders;
