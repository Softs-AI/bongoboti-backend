import AffiliatePayment from "../AdminModels/AffiliatePaymentModel";
import CouponOrder from "../Models/CouponOrderModel";
import {
  CANCELED_STATUSES,
  COMPLETED_STATUSES,
  RETURNED_STATUSES,
} from "./UserOrderStats";

/** An affiliate can ask to be paid once this much (BDT) is withdrawable. */
export const MIN_AFFILIATE_WITHDRAWAL = 5000;

/** Roles that see every affiliate's figures; everyone else sees their own. */
const AFFILIATE_MANAGER_ROLES = ["super-admin", "admin"];
export const canManageAffiliates = (user: any) =>
  AFFILIATE_MANAGER_ROLES.includes(user?.role);

/**
 * An affiliate's figures are always derived from their coupon orders and
 * payment requests, never kept as running counters. Counters drifted whenever
 * a status was repeated, undone or changed from somewhere that forgot to
 * update them (POS webhook, Pathao sync).
 */
export interface AffiliateStats {
  totalOrderCount: number;
  totalOrderAmount: number;
  totalPendingOrderCount: number;
  totalPendingOrderAmount: number;
  totalPendingEarning: number;
  totalDeliveredOrderCount: number;
  totalDeliveredOrderAmount: number;
  totalDeliveredEarning: number;
  totalCancelledOrderCount: number;
  /** Commission lost to cancelled orders. */
  totalCancelledOrderAmount: number;
  totalReturnedOrderCount: number;
  /** Commission lost to returned orders. */
  totalReturnedOrderAmount: number;
  totalEarning: number;
  totalGivenDiscountToCustomer: number;
  withdrawAbleAmount: number;
  paymentRequestedAmount: number;
  totalPaidAmount: number;
}

export const emptyAffiliateStats = (): AffiliateStats => ({
  totalOrderCount: 0,
  totalOrderAmount: 0,
  totalPendingOrderCount: 0,
  totalPendingOrderAmount: 0,
  totalPendingEarning: 0,
  totalDeliveredOrderCount: 0,
  totalDeliveredOrderAmount: 0,
  totalDeliveredEarning: 0,
  totalCancelledOrderCount: 0,
  totalCancelledOrderAmount: 0,
  totalReturnedOrderCount: 0,
  totalReturnedOrderAmount: 0,
  totalEarning: 0,
  totalGivenDiscountToCustomer: 0,
  withdrawAbleAmount: 0,
  paymentRequestedAmount: 0,
  totalPaidAmount: 0,
});

const roundMoney = (value: number) => Math.round(value * 100) / 100 || 0;

const roundStats = (stats: AffiliateStats) => {
  (Object.keys(stats) as (keyof AffiliateStats)[]).forEach((key) => {
    stats[key] = roundMoney(stats[key]);
  });
  return stats;
};

/** Commission left for the affiliate after the discount they gave away. */
const netCommission = (couponOrder: any) =>
  Number(couponOrder.generatedProfitOnAffiliate || 0) -
  Number(couponOrder.discount || 0);

/** Delivered, and not part of an open or settled payment request yet. */
export const isWithdrawable = (couponOrder: any) =>
  COMPLETED_STATUSES.includes(couponOrder.orderDetails?.orderStatus) &&
  (couponOrder.paymentStatus ?? "un-paid") === "un-paid";

export const sumNetCommission = (couponOrders: any[]) =>
  roundMoney(
    couponOrders.reduce((sum, order) => sum + netCommission(order), 0),
  );

export const summariseAffiliate = (
  couponOrders: any[],
  payments: any[],
): AffiliateStats => {
  const stats = emptyAffiliateStats();

  for (const couponOrder of couponOrders) {
    // The order itself was deleted: nothing was sold.
    if (!couponOrder.orderDetails) continue;

    const status = couponOrder.orderDetails.orderStatus;
    const amount = Number(couponOrder.totalProductPrice || 0);
    const commission = Number(couponOrder.generatedProfitOnAffiliate || 0);

    stats.totalOrderCount += 1;
    stats.totalOrderAmount += amount;

    if (COMPLETED_STATUSES.includes(status)) {
      stats.totalDeliveredOrderCount += 1;
      stats.totalDeliveredOrderAmount += amount;
      stats.totalDeliveredEarning += netCommission(couponOrder);
      stats.totalEarning += commission;
      stats.totalGivenDiscountToCustomer += Number(couponOrder.discount || 0);
    } else if (CANCELED_STATUSES.includes(status)) {
      stats.totalCancelledOrderCount += 1;
      stats.totalCancelledOrderAmount += commission;
    } else if (RETURNED_STATUSES.includes(status)) {
      stats.totalReturnedOrderCount += 1;
      stats.totalReturnedOrderAmount += commission;
    } else {
      stats.totalPendingOrderCount += 1;
      stats.totalPendingOrderAmount += amount;
      stats.totalPendingEarning += netCommission(couponOrder);
    }

    if (isWithdrawable(couponOrder)) {
      stats.withdrawAbleAmount += netCommission(couponOrder);
    }
  }

  for (const payment of payments) {
    const amount = Number(payment.amount || 0);
    if (payment.status === "PENDING") stats.paymentRequestedAmount += amount;
    // A settled request is APPROVED; older rows say PAID.
    if (payment.status === "APPROVED" || payment.status === "PAID")
      stats.totalPaidAmount += amount;
  }

  return roundStats(stats);
};

/** Current figures of the given affiliates, keyed by user id. */
export const getAffiliateStats = async (
  userIds: any[],
): Promise<Map<string, AffiliateStats>> => {
  const [couponOrders, payments] = await Promise.all([
    CouponOrder.find({ couponCreatorDetails: { $in: userIds } })
      .select(
        "couponCreatorDetails orderDetails totalProductPrice generatedProfitOnAffiliate discount paymentStatus",
      )
      .populate({ path: "orderDetails", select: "orderStatus" })
      .lean(),
    AffiliatePayment.find({ affiliateUser: { $in: userIds } })
      .select("affiliateUser amount status")
      .lean(),
  ]);

  const groupByUser = (rows: any[], field: string) => {
    const groups = new Map<string, any[]>();
    rows.forEach((row) => {
      const key = String(row[field]);
      const group = groups.get(key);
      if (group) group.push(row);
      else groups.set(key, [row]);
    });
    return groups;
  };
  const ordersByUser = groupByUser(couponOrders, "couponCreatorDetails");
  const paymentsByUser = groupByUser(payments, "affiliateUser");

  return new Map(
    userIds.map((id) => [
      String(id),
      summariseAffiliate(
        ordersByUser.get(String(id)) ?? [],
        paymentsByUser.get(String(id)) ?? [],
      ),
    ]),
  );
};

export const addAffiliateStats = (all: AffiliateStats[]): AffiliateStats => {
  const total = emptyAffiliateStats();
  all.forEach((stats) => {
    (Object.keys(total) as (keyof AffiliateStats)[]).forEach((key) => {
      total[key] += stats[key];
    });
  });
  return roundStats(total);
};
