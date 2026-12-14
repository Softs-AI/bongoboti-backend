const mongoose = require("mongoose");

const smsSchema = new mongoose.Schema(
  {
    userDetails: {
      type: mongoose.Types.ObjectId,
      required: false,
      ref: "Users",
    },
    mobileNumber: {
      type: String,
      required: true,
    },
    message: {
      type: String,
      required: true,
    },
    status: {
      type: String,
      required: true,
    },
  },
  { timestamps: true }
);

const SmsHistory = mongoose.model("SmsHistory", smsSchema);

export default SmsHistory;
