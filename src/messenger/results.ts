import MessengerMessage from "../AdminModels/MessengerMessageModel";
import Order from "../Models/OrderModel";
import { AI_ORDER_SOURCE } from "../calls/makeOrder";
import { answerSeconds, median } from "./answerTime";

/** What the AI did in the last days. */
export const aiResults = async (days: number) => {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const [lines, [orders]] = await Promise.all([
    MessengerMessage.find({ sentAt: { $gte: since } }).select("conversationId from sentAt").sort({ sentAt: 1, _id: 1 }).lean(),
    Order.aggregate([
      { $match: { createdFrom: AI_ORDER_SOURCE, createdAt: { $gte: since }, orderStatus: { $nin: ["Cancelled", "Duplicate Order", "Refunded"] } } },
      { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: "$totalAmount" } } },
    ]),
  ]);
  return {
    days,
    customers: new Set(lines.filter((l) => l.from === "customer").map((l) => String(l.conversationId))).size,
    answerSeconds: median(answerSeconds(lines)),
    orders: orders?.count ?? 0,
    amount: orders?.amount ?? 0,
  };
};
