// import { Worker } from "bullmq";
import mongoose from "mongoose";
// import { bullRedisConnection } from "./redisConnection";

import AffiliateUsers from "../AdminModels/AffiliateUserModel";
import IncompleteOrders from "../AdminModels/IncompleteOrderModel";
import Cart from "../Models/CardModel";
import Checkout from "../Models/CheckoutModel";
import CouponOrder from "../Models/CouponOrderModel";
import Order from "../Models/OrderModel";
import Users from "../Models/UserModels";
import Wishlist from "../Models/WishlistModels";

import { IncreaseOrderSerial } from "../Controllers/SettingsController";
import { AddNewHistory } from "../Utils/HistoryUtils";
import { isBengaliText } from "../Utils/isBanglaText";
import { SendMessageToSingleNumber } from "../Utils/SendMessage";
import { sendSocketNotification } from "../Utils/SocketConnection";
import { createDraftOrderInRetailPilot } from "./orderPostProcessing";
import { recalculateUserOrderStats } from "../Utils/UserOrderStats";
import { sendOrderConfirmationEmail } from "../Utils/OrderEmail";

/* =========================================================
   🔥 BACKGROUND PROCESS FUNCTION
========================================================= */
interface OrderProcessingJobData {
  mongoOrderId: string;
  couponOrderId?: string;
  userId: string;
  productIdList: string[];
  sessionId?: string;
  phoneNumber?: string;
  createdFrom?: string;
  userDetails: any;
  productPrice: number;
  deliveryCharge: number;
  discount: number;
  orderId: string;
  newOrderData: any;
  reqBody: any;
  products: any[];
}

export const processOrderBackground = async (
  jobData: OrderProcessingJobData,
) => {
  const {
    mongoOrderId,
    couponOrderId,
    userId,
    sessionId,
    phoneNumber,
    productIdList,
    createdFrom,
    userDetails,
    reqBody,
    products,
    deliveryCharge,
    discount,
    orderId,
  } = jobData;

  try {
    // console.log("ami ese gechi", jobData);

    try {
      await createDraftOrderInRetailPilot({
        userDetails,
        reqBody,
        products,
        deliveryCharge,
        discount,
        orderId,
        // Referral and points discounts go to POS as part of the same flat
        // discount, so POS totals match what the customer was charged.
        offerDiscount:
          Number(jobData.newOrderData?.offerDiscount ?? 0) +
          Number(jobData.newOrderData?.referralDiscount ?? 0) +
          Number(jobData.newOrderData?.pointsRedeemed ?? 0),
      });
    } catch (error: any) {
      console.error(
        "Failed to create draft order in Retail Pilot:",
        error?.response?.data || error?.message,
      );
    }

    const order = await Order.findById(mongoOrderId);
    if (!order) {
      throw new Error(`Order not found for id: ${mongoOrderId}`);
    }

    const user = await Users.findById(userId);
    if (!user) {
      throw new Error(`User not found for id: ${userId}`);
    }

    /* 0 Increase order serial */
    await IncreaseOrderSerial();

    /* 1️⃣ UPDATE USER STATS */
    await recalculateUserOrderStats(userId);

    /* 2️⃣ HANDLE AFFILIATE (COUPON) */
    if (couponOrderId) {
      const couponOrder = await CouponOrder.findById(couponOrderId);
      if (couponOrder?.couponCreatorDetails) {
        const affiliate = await AffiliateUsers.findOne({
          affiliateUser: couponOrder.couponCreatorDetails,
        });
        if (affiliate) {
          affiliate.totalOrderCount += 1;
          affiliate.totalOrderAmount += couponOrder.totalProductPrice;
          affiliate.totalPendingOrderCount += 1;
          affiliate.totalPendingEarning +=
            Number(couponOrder.generatedProfitOnAffiliate || 0) -
            Number(couponOrder.discount || 0);
          await affiliate.save();
        }
      }
    }

    /* 3️⃣ DELETE CART + CHECKOUT */
    await Cart.deleteMany({
      userId: new mongoose.Types.ObjectId(userId),
      productId: { $in: productIdList },
    });
    await Checkout.findOneAndDelete({ userId });
    // Admin ordered from the wishlist: those products are no longer pending.
    if (createdFrom === "unsuccess wishlist") {
      await Wishlist.deleteMany({
        userId: new mongoose.Types.ObjectId(userId),
        productId: { $in: productIdList },
      });
    }

    /* 4️⃣ DELETE INCOMPLETE ORDER */

    let deletedOrder = null;

    // 1️⃣ Try deleting by sessionId first
    if (sessionId) {
      deletedOrder = await IncompleteOrders.findOneAndDelete({
        sessionId,
      });

      if (deletedOrder) {
        console.log("🗑 Deleted incomplete order by sessionId");
      }
    }

    // 2️⃣ If not found by sessionId, try phoneNumber
    if (!deletedOrder && phoneNumber) {
      deletedOrder = await IncompleteOrders.findOneAndDelete({
        phoneNumber,
      });

      if (deletedOrder) {
        console.log("🗑 Deleted incomplete order by phoneNumber");
      }
    }

    // Optional debug
    if (!deletedOrder) {
      console.log("⚠️ No incomplete order found to delete");
    }

    /* 5️⃣ SEND SMS */
    await SendMessageToSingleNumber({
      phoneNumber: user.mobileNumber,
      message: `Hi Dear ${
        isBengaliText(user?.name?.split(" ")[0])
          ? "Sir/Maam"
          : user?.name?.split(" ")[0]
      }
Your order ${order.orderId.replace(/^[A-Z]+-/, "")} placed successfully on Bongoboti
Track: https://bongoboti.com/track/${order.orderId}
For Query Call: 01XXX-XXXXXX
Thank you`,
      userId,
    });

    /* 5️⃣.1 CONFIRMATION EMAIL (only when the customer gave an email).
       Not awaited: the mail service must never slow down or fail the order. */
    if (order.email) {
      void sendOrderConfirmationEmail(order.toObject ? order.toObject() : order);
    }

    /* 6️⃣ SOCKET NOTIFICATION */
    sendSocketNotification({
      title: "New Order Placed",
      message: `${user.name} placed an order ${order.orderId} of amount ${order.totalAmount} BDT`,
    });

    /* 7️⃣ HISTORY LOG */
    /* await AddNewHistory({
      userId,
      title: "Order Background Process Completed",
      descriptions: `Order ${order.orderId} processed in background`,
    }); */

    console.log("✅ Background process completed:", order.orderId);
  } catch (error: any) {
    console.error("❌ Background process failed:", error.message);
    await AddNewHistory({
      userId,
      title: "Order Background Process Failed",
      descriptions: error.message,
    });
    throw error; // allow retry
  }
};

/* =========================================================
   🔥 WORKER
========================================================= */

/* const worker = new Worker(
  "order-processing",
  async (job) => {
    await processOrderBackground(job.data);
  },
  {
    connection: bullRedisConnection,
    concurrency: 5,
  },
);

worker.on("error", (err) => {
  console.error("Worker error:", err);
});
worker.on("completed", (job) => console.log(`🎉 Job ${job.id} completed`));
worker.on("failed", (job, err) =>
  console.error(`🔥 Job ${job?.id} failed:`, err.message),
); */
