import AffiliateUsers from "../AdminModels/AffiliateUserModel";
import CouponOrder from "../Models/CouponOrderModel";

/**
 * Update affiliate earnings and stats based on order status
 */
export const handleAffiliateEarnings = async (
  orderId: string,
  status: string,
  orderDetails: any
) => {
  try {
    // Find coupon order linked with this order
    const couponOrder = await CouponOrder.findOne({
      orderDetails: orderId,
    });

    if (!couponOrder || !couponOrder.couponCreatorDetails) return;

    // Find affiliate user earning record
    const affiliateEarning = await AffiliateUsers.findOne({
      affiliateUser: couponOrder.couponCreatorDetails,
    });

    if (!affiliateEarning) return;

    const profit = couponOrder.generatedProfitOnAffiliate || 0;
    const discount = couponOrder.discount || 0;
    const effectiveProfit = profit - discount;

    switch (status) {
      case "Delivered":
        affiliateEarning.totalDeliveredOrderCount += 1;
        affiliateEarning.totalDeliveredOrderAmount +=
          Number(orderDetails.productPrice) - Number(orderDetails.discount);
        affiliateEarning.totalEarning += profit;
        affiliateEarning.withdrawAbleAmount += effectiveProfit;
        affiliateEarning.totalGivenDiscountToCustomer += discount;
        affiliateEarning.totalPendingOrderCount -= 1;
        affiliateEarning.totalPendingEarning -= effectiveProfit;
        break;

      case "Cancelled":
      case "Duplicate Order":
        affiliateEarning.totalPendingOrderCount -= 1;
        affiliateEarning.totalPendingEarning -= effectiveProfit;
        affiliateEarning.totalCancelledOrderCount += 1;
        affiliateEarning.totalCancelledOrderAmount += profit;
        break;

      case "Delivery Failed":
        affiliateEarning.totalPendingOrderCount -= 1;
        affiliateEarning.totalPendingEarning -= effectiveProfit;
        affiliateEarning.totalReturnedOrderCount += 1;
        affiliateEarning.totalReturnedOrderAmount += profit;
        break;

      case "Return":
        affiliateEarning.totalPendingOrderCount -= 1;
        affiliateEarning.totalPendingEarning -= effectiveProfit;
        affiliateEarning.totalReturnedOrderCount += 1;
        affiliateEarning.totalReturnedOrderAmount += profit;
        break;

      default:
        // no affiliate impact
        break;
    }

    await affiliateEarning.save();
  } catch (error) {
    console.error("Affiliate update failed:", error);
  }
};
