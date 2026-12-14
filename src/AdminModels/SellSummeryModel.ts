const mongoose = require("mongoose");

export interface SellSummeryType {
  createdAt: Date;
  updatedAt: Date;
  totalProductCount: number;
  totalProfit: number;
  totalOrderCount: number;
  totalOrderAmount: number;
  totalCompletedOrderCount: number;
  totalCompletedOrderAmount: number;
  totalPendingOrderCount: number;
  totalPendingOrderAmount: number;
  totalCanceledOrderCount: number;
  totalCanceledOrderAmount: number;
  totalReturnedOrderCount: number;
  totalReturnedOrderAmount: number;
}
const sellSummerySchema = new mongoose.Schema(
  {
    totalProductCount: { type: Number, required: false, default: 0 },
    totalProfit: { type: Number, required: false, default: 0 },
    totalOrderCount: { type: Number, required: false, default: 0 },
    totalOrderAmount: { type: Number, required: false, default: 0 },
    totalCompletedOrderCount: { type: Number, required: false, default: 0 },
    totalCompletedOrderAmount: { type: Number, required: false, default: 0 },
    totalPendingOrderCount: { type: Number, required: false, default: 0 },
    totalPendingOrderAmount: { type: Number, required: false, default: 0 },
    totalCanceledOrderCount: { type: Number, required: false, default: 0 },
    totalCanceledOrderAmount: { type: Number, required: false, default: 0 },
    totalReturnedOrderCount: { type: Number, required: false, default: 0 },
    totalReturnedOrderAmount: { type: Number, required: false, default: 0 },
  },
  { timestamps: true }
);

const SellSummery = mongoose.model("SellSummery", sellSummerySchema);

export default SellSummery;
