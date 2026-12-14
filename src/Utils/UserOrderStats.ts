import { Types } from "mongoose";
import Order from "../Models/OrderModel";
import Users from "../Models/UserModels";

/**
 * A customer's order stats (totalOrderCount, totalPendingOrderAmount, …) are
 * always derived from their orders. Every place that changes an order's status
 * or amount calls `recalculateUserOrderStats`, instead of nudging the counters
 * by +1/-1 — those nudges drifted whenever a status was skipped, repeated or
 * changed from somewhere new (POS webhook, Pathao sync, admin panel).
 *
 * Buckets:
 *   pending   – "Pending" (placed, not yet confirmed)
 *   confirmed – every other open status (Confirmed, Tracking Id Added, In Courier…)
 *   completed – Delivered / Completed
 *   canceled  – Cancelled / Duplicate Order
 *   returned  – Refunded / Delivery Failed / Return / Paid Return
 */
export const COMPLETED_STATUSES = ["Delivered", "Completed"];
export const CANCELED_STATUSES = ["Cancelled", "Duplicate Order"];
export const RETURNED_STATUSES = [
  "Refunded",
  "Delivery Failed",
  "Return",
  "Paid Return",
];
export const PENDING_STATUSES = ["Pending"];

export const USER_STATS_FIELDS = [
  "totalOrderCount",
  "totalOrderAmount",
  "totalPendingOrderCount",
  "totalPendingOrderAmount",
  "totalConfirmedOrderCount",
  "totalConfirmedOrderAmount",
  "totalCompletedOrderCount",
  "totalCompletedOrderAmount",
  "totalCanceledOrderCount",
  "totalCanceledOrderAmount",
  "totalReturnedOrderCount",
  "totalReturnedOrderAmount",
] as const;

export type UserOrderStats = Record<(typeof USER_STATS_FIELDS)[number], number>;

export const emptyUserOrderStats = (): UserOrderStats =>
  Object.fromEntries(USER_STATS_FIELDS.map((f) => [f, 0])) as UserOrderStats;

export const addOrderToUserStats = (
  stats: UserOrderStats,
  order: { orderStatus?: string; totalAmount?: number },
) => {
  const amount = Number(order.totalAmount || 0);
  const status = order.orderStatus ?? "Pending";

  stats.totalOrderCount += 1;
  stats.totalOrderAmount += amount;

  if (COMPLETED_STATUSES.includes(status)) {
    stats.totalCompletedOrderCount += 1;
    stats.totalCompletedOrderAmount += amount;
  } else if (CANCELED_STATUSES.includes(status)) {
    stats.totalCanceledOrderCount += 1;
    stats.totalCanceledOrderAmount += amount;
  } else if (RETURNED_STATUSES.includes(status)) {
    stats.totalReturnedOrderCount += 1;
    stats.totalReturnedOrderAmount += amount;
  } else if (PENDING_STATUSES.includes(status)) {
    stats.totalPendingOrderCount += 1;
    stats.totalPendingOrderAmount += amount;
  } else {
    stats.totalConfirmedOrderCount += 1;
    stats.totalConfirmedOrderAmount += amount;
  }
  return stats;
};

/** Rebuilds one customer's stats from their orders. Never throws. */
export const recalculateUserOrderStats = async (userId: any) => {
  if (!userId || !Types.ObjectId.isValid(String(userId))) return null;
  try {
    const orders = await Order.find({ userId })
      .select("orderStatus totalAmount")
      .lean();
    const stats = emptyUserOrderStats();
    for (const order of orders as any[]) addOrderToUserStats(stats, order);
    await Users.updateOne({ _id: userId }, { $set: stats });
    return stats;
  } catch (error) {
    console.error(`Could not recalculate stats for user ${userId}:`, error);
    return null;
  }
};
