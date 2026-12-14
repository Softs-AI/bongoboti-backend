const mongoose = require("mongoose");

export interface HistoryType {
  productId: string;
  quantity: number;
  userId: string;
}

const historyLogSchema = new mongoose.Schema(
  {
    userDetails: {
      type: mongoose.Types.ObjectId,
      required: false,
      ref: "Users",
    },
    title: {
      type: String,
      required: true,
    },
    descriptions: {
      type: String,
      required: true,
    },
  },
  { timestamps: true }
);

const History = mongoose.model("History", historyLogSchema);

export default History;
