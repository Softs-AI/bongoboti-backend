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
