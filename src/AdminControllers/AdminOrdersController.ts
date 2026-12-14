import { RequestHandler } from "express";
import AffiliateUsers from "../AdminModels/AffiliateUserModel";
import BulkPdf from "../AdminModels/BuldPdfModel";
import CouponOrder from "../Models/CouponOrderModel";
import Order, { OrderedProductType } from "../Models/OrderModel";
import Product, { SingleProductType } from "../Models/ProductsModel";
import Users from "../Models/UserModels";
import { AddNewHistory } from "../Utils/HistoryUtils";
import { createAdminNotification } from "../Utils/AdminNotifications";
import {
  percentOf,
  REFERRAL_DISCOUNT_PERCENT,
  syncOrderWalletWithStatus,
} from "../Utils/ReferralWallet";
import { SendMessageToSingleNumber } from "../Utils/SendMessage";
import { recalculateUserOrderStats } from "../Utils/UserOrderStats";

/** Filters shared by the order list and its summary (everything but status). */
const buildOrderListFilter = (params: any) => {
  const { orderId, phoneNumber, name, createdFrom, customerSource } = params;
  const query: any = {};
  if (orderId && typeof orderId === "string") {
    query.orderId = { $regex: orderId, $options: "i" };
  }
  if (phoneNumber && typeof phoneNumber === "string") {
    query.phoneNumber = phoneNumber;
  }
  if (name && typeof name === "string") {
    query.name = { $regex: name, $options: "i" };
  }
  if (createdFrom && typeof createdFrom === "string" && createdFrom !== "All") {
    query.createdFrom = createdFrom;
  }
  if (
    customerSource &&
    typeof customerSource === "string" &&
    customerSource !== "All"
  ) {
    query.customerSource = customerSource;
  }
  return query;
};

/**
 * Counts/amounts per status for the order list's current filters (status
 * excluded, so every status chip shows its number), plus the order-source and
 * customer-source values for the filter dropdowns.
 */
export const getAdminOrderListSummary: RequestHandler = async (req, res) => {
  try {
    const filter = buildOrderListFilter(req.query);
    const [statuses, createdFromOptions, customerSourceOptions] =
      await Promise.all([
        Order.aggregate([
          { $match: filter },
          {
            $group: {
              _id: "$orderStatus",
              count: { $sum: 1 },
              amount: { $sum: { $ifNull: ["$totalAmount", 0] } },
            },
          },
          { $project: { _id: 0, status: "$_id", count: 1, amount: 1 } },
          { $sort: { count: -1 } },
        ]),
        Order.distinct("createdFrom"),
        Order.distinct("customerSource"),
      ]);

    const total = statuses.reduce(
      (acc: any, s: any) => ({
        count: acc.count + s.count,
        amount: acc.amount + s.amount,
      }),
      { count: 0, amount: 0 }
    );
    const clean = (values: any[]) =>
      values
        .filter((v) => typeof v === "string" && v.trim())
        .sort((a, b) => a.localeCompare(b));

    return res.status(200).json({
      success: true,
      message: "Order summary retrieved successfully",
      result: {
        total,
        statuses,
        createdFromOptions: clean(createdFromOptions),
        customerSourceOptions: clean(customerSourceOptions),
      },
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

export const getAdminOrderList: RequestHandler = async (req, res) => {
  const {
    page,
    size,
    orderId,
    phoneNumber,
    orderStatus,
    name,
    hasCoupon,
    orderType,
  } = req.query;
  const { tokenPayload } = req.body;
  const query: any = buildOrderListFilter(req.query);
  const skip = (Number(page) - 1) * Number(size);
  if (orderStatus && typeof orderStatus === "string" && orderStatus !== "All") {
    query.orderStatus = orderStatus;
  }

  // Filter for orders that have a coupon
  if (hasCoupon && hasCoupon === "true") {
    query["coupon.couponDetails"] = { $ne: null };
  }

  // Optionally, if you want to filter orders by coupons created by the logged-in user
  if (tokenPayload?._id && orderType === "only-me") {
    query["coupon.couponCreatorDetails"] = tokenPayload?._id;
  }

  const totalCount = await Order.countDocuments(query);

  try {
    const orderItems = await Order.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(Number(size))
      .populate(
        "userId",
        "-username -password -name -mobileNumber -email -address -role"
      )
      .populate({
        path: "coupon",
        populate: [
          {
            path: "couponDetails",
            select: "couponCode",
          },
          {
            path: "couponCreatorDetails",
            select: "name email mobileNumber role", // Selecting the fields you want from the Users model
          },
        ],
      })
      .exec();

    return res.status(200).json({
      message: "Order list retrieved successfully",
      results: orderItems,
      success: true,
      totalCount,
      totalPage: Math.ceil(totalCount / Number(size)) || 1,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

export const getAdminSingleOrderDetailsById: RequestHandler = async (
  req,
  res
) => {
  const { orderId } = req.params;

  try {
    const orderDetails = await Order.findOne({ orderId }).populate(
      "userId",
      "-password -username -email -mobileNumber -address -role"
    );

    return res.status(200).json({
      message: "Order details retrieved successfully",
      result: orderDetails,
      status: true,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

/* ------------------------------------------------ notification helpers */

const CANCEL_LIKE_STATUSES = new Set([
  "Cancelled",
  "Refunded",
  "Delivery Failed",
  "Duplicate Order",
]);

/**
 * Which status changes deserve an admin notification: cancellations and
 * similar (critical for a cancel), and moving an order back out of a final
 * state (e.g. Delivered → Processing). Routine forward moves are left to the
 * history log so the bell doesn't drown in them.
 */
const orderStatusAlert = (oldStatus: string, newStatus: string) => {
  if (!newStatus || oldStatus === newStatus) return null;
  if (newStatus === "Cancelled")
    return { type: "order_cancelled" as const, severity: "critical" as const, title: "Order cancelled" };
  if (CANCEL_LIKE_STATUSES.has(newStatus))
    return { type: "order_status_changed" as const, severity: "warning" as const, title: `Order marked ${newStatus}` };
  if (oldStatus === "Delivered" || CANCEL_LIKE_STATUSES.has(oldStatus))
    return { type: "order_status_changed" as const, severity: "warning" as const, title: `Order reopened from ${oldStatus}` };
  return null;
};

const orderMeta = (order: any, extra: Record<string, any> = {}) => ({
  customerName: order?.name ?? "",
  phoneNumber: order?.phoneNumber ?? "",
  orderStatus: order?.orderStatus ?? "",
  totalAmount: order?.totalAmount ?? 0,
  paidAmount: order?.paidAmount ?? 0,
  itemCount: (order?.products ?? []).length,
  ...extra,
});

const describeOrderItemChanges = (before: any[], after: any[]) => {
  const key = (item: any) => String(item?.productId ?? "");
  const beforeMap = new Map(before.map((item) => [key(item), item]));
  const afterMap = new Map(after.map((item) => [key(item), item]));
  const changes: { field: string; label: string; from: string; to: string }[] = [];
  afterMap.forEach((item, id) => {
    const old = beforeMap.get(id);
    if (!old) {
      changes.push({ field: "products", label: `Added: ${item?.name ?? id}`, from: "—", to: `x${item?.quantity}` });
    } else if (Number(old.quantity) !== Number(item.quantity)) {
      changes.push({ field: "products", label: `Quantity: ${item?.name ?? id}`, from: `x${old.quantity}`, to: `x${item.quantity}` });
    }
  });
  beforeMap.forEach((item, id) => {
    if (!afterMap.has(id))
      changes.push({ field: "products", label: `Removed: ${item?.name ?? id}`, from: `x${item?.quantity}`, to: "—" });
  });
  return changes;
};

export const adminUpdateOrderStatus: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;
  const { orderId } = req.params;
  const { newStatus, message, userId } = req.body; // Assuming you send the newStatus and message in the request body

  try {
    // Find the order by orderId and userId
    const order = await Order.findOne({ orderId, userId });

    if (!order) {
      return res.status(404).json({ message: "Order not found" });
    }
    const oldStatus = order.orderStatus;

    // Update the order status
    order.orderStatus = newStatus;

    // Create a new transaction history object
    const transactionHistoryItem = {
      time: new Date(),
      message: message,
    };

    // Push the new transaction history item to the array
    order.trackingHistory.push(transactionHistoryItem);

    const productPromises = (order.products || []).map(async (product: any) => {
      const singleProduct: SingleProductType = await Product.findOne({
        id: product.productId,
      });

      if (newStatus === "Cancelled" || newStatus === "Refunded") {
        await Product.findOneAndUpdate(
          { id: product?.productId },
          {
            $set: {
              availableQuantity:
                Number(singleProduct?.availableQuantity) +
                Number(product?.quantity),
              totalSold:
                Number(singleProduct?.totalSold) - Number(product?.quantity),
            },
          },
          { new: true }
        );
      }
    });

    // Put returned stock back before the order is saved as cancelled/refunded.
    if (
      newStatus === "Cancelled" ||
      newStatus === "Refunded" ||
      newStatus === "Delivery Failed"
    ) {
      await Promise.all(productPromises);
    }

    // Save the updated order
    await order.save();

    // Delivered: pay the pending points. Cancelled/returned: give back
    // redeemed points, take back earned ones.
    await syncOrderWalletWithStatus(order);

    // Customer stats are rebuilt from their orders, so they can't drift.
    await recalculateUserOrderStats(order.userId);

    if (
      newStatus === "Delivered" ||
      newStatus === "Cancelled" ||
      newStatus === "Delivery Failed" ||
      newStatus === "Duplicate Order"
    ) {
      // Check if order is linked to a CouponOrder
      const couponOrder = await CouponOrder.findOne({
        orderDetails: order._id,
      });

      if (couponOrder && couponOrder.couponCreatorDetails) {
        const affiliateEarning = await AffiliateUsers.findOne({
          affiliateUser: couponOrder.couponCreatorDetails,
        });

        if (newStatus === "Delivered") {
          if (affiliateEarning) {
            affiliateEarning.totalDeliveredOrderCount += 1;
            affiliateEarning.totalDeliveredOrderAmount +=
              Number(order.productPrice) - Number(order.discount);
            affiliateEarning.totalEarning +=
              couponOrder.generatedProfitOnAffiliate || 0;
            affiliateEarning.withdrawAbleAmount +=
              couponOrder.generatedProfitOnAffiliate - couponOrder.discount ||
              0;
            affiliateEarning.totalGivenDiscountToCustomer +=
              couponOrder.discount || 0;
            affiliateEarning.totalPendingOrderCount -= 1;
            affiliateEarning.totalPendingEarning -=
              couponOrder.generatedProfitOnAffiliate - couponOrder.discount;
          }
        }
        if (newStatus === "Cancelled" || newStatus === "Duplicate Order") {
          if (affiliateEarning) {
            affiliateEarning.totalPendingOrderCount -= 1;
            affiliateEarning.totalPendingEarning -=
              couponOrder.generatedProfitOnAffiliate - couponOrder.discount;
            affiliateEarning.totalCancelledOrderCount += 1;
            affiliateEarning.totalCancelledOrderAmount +=
              couponOrder.generatedProfitOnAffiliate;
          }
        }
        if (newStatus === "Delivery Failed") {
          if (affiliateEarning) {
            affiliateEarning.totalPendingOrderCount -= 1;
            affiliateEarning.totalPendingEarning -=
              couponOrder.generatedProfitOnAffiliate - couponOrder.discount;
            affiliateEarning.totalReturnedOrderCount += 1;
            affiliateEarning.totalReturnedOrderAmount +=
              couponOrder.generatedProfitOnAffiliate;
          }
        }
        await affiliateEarning?.save();
      }
    }

    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Order Status Update",
      descriptions: `Order Status of order id <strong>${order?.orderId}</strong> updated from <strong>${oldStatus}</strong> to <strong>${newStatus}</strong>`,
    });

    const alert = orderStatusAlert(oldStatus, newStatus);
    if (alert) {
      await createAdminNotification({
        type: alert.type,
        severity: alert.severity,
        title: alert.title,
        message: `${req.body.user?.name ?? "An admin"} changed order ${order.orderId} from ${oldStatus} to ${newStatus}.`,
        entityType: "order",
        entityId: order.orderId,
        entityLabel: `Order ${order.orderId}`,
        link: `/orders/${order.orderId}`,
        actor: req.body.user,
        changes: [
          { field: "orderStatus", label: "Order status", from: String(oldStatus ?? ""), to: String(newStatus ?? "") },
        ],
        meta: orderMeta(order, message ? { note: message } : {}),
      });
    }

    return res.status(200).json({
      message: "Order status updated successfully",
      status: true,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

export const adminAddOrderTracking: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;
  const { orderId } = req.params;
  const { trackingId, userId, deliveryCost } = req.body; // Assuming you send the newStatus and message in the request body

  try {
    // Find the order by orderId and userId
    const order = await Order.findOne({ orderId, userId });

    if (!order) {
      return res.status(404).json({ message: "Order not found" });
    }
    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Order Status Update",
      descriptions: `Order Status of order id <strong>${order?.orderId}</strong> updated from <strong>${order?.orderStatus}</strong> to <strong>Tracking Id Added</strong>`,
    });

    // Update the order status
    order.courierTracking = trackingId;
    order.orderStatus = "Tracking Id Added";
    order.deliveryCost = deliveryCost ? deliveryCost : order.deliveryCost;

    // Create a new transaction history object
    const transactionHistoryItem = {
      time: new Date(),
      message: "Courier Tracking Id Added",
    };

    // Push the new transaction history item to the array
    order.trackingHistory.push(transactionHistoryItem);

    // Save the updated order
    await order.save();
    await recalculateUserOrderStats(order.userId);

    return res.status(200).json({
      message: "Order Tracking Id added successfully",
      status: true,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

export const adminUpdateDeliveryCharge: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;
  const { orderId } = req.params;
  const { deliveryCharge, userId } = req.body;

  try {
    const order = await Order.findOne({ orderId, userId });

    if (!order) {
      return res.status(404).json({ message: "Order not found" });
    }

    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Delivery Charge Update",
      descriptions: `Delivery Charge of order id <strong>${order?.orderId}</strong> updated from <strong>${order?.deliveryCharge}</strong> to <strong>${deliveryCharge}</strong>`,
    });

    await createAdminNotification({
      type: "order_updated",
      severity: "warning",
      title: "Order delivery charge changed",
      message: `${req.body.user?.name ?? "An admin"} changed the delivery charge of order ${order.orderId} from ${order.deliveryCharge} to ${deliveryCharge}.`,
      entityType: "order",
      entityId: order.orderId,
      entityLabel: `Order ${order.orderId}`,
      link: `/orders/${order.orderId}`,
      actor: req.body.user,
      changes: [
        { field: "deliveryCharge", label: "Delivery charge", from: String(order.deliveryCharge ?? ""), to: String(deliveryCharge ?? "") },
        { field: "totalAmount", label: "Total amount", from: String(order.totalAmount ?? ""), to: String(Number(order.totalAmount ?? 0) + Number(deliveryCharge) - Number(order.deliveryCharge ?? 0)) },
      ],
      meta: orderMeta(order),
    });

    const chargeChange = deliveryCharge - order.deliveryCharge;
    order.deliveryCharge = deliveryCharge;
    order.totalAmount += chargeChange;
    order.dueAmount += chargeChange;

    await order.save();
    await recalculateUserOrderStats(order.userId);

    return res.status(200).json({
      message: "Delivery Cost added successfully",
      status: true,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

export const adminUpdateDeliveryCost: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;
  const { orderId } = req.params;
  const { deliveryCost, userId } = req.body; // Assuming you send the newStatus and message in the request body

  try {
    const order = await Order.findOne({ orderId, userId });

    if (!order) {
      return res.status(404).json({ message: "Order not found" });
    }
    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Delivery Cost Update",
      descriptions: `Delivery Cost of order id <strong>${order?.orderId}</strong> updated from <strong>${order?.deliveryCost}</strong> to <strong>${deliveryCost}</strong>`,
    });

    order.deliveryCost = deliveryCost;

    await order.save();

    return res.status(200).json({
      message: "Delivery Cost added successfully",
      status: true,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

export const adminUpdateDeliveryAddress: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;
  const { orderId } = req.params;
  const { name, deliveryAddress, phoneNumber, userId, note } = req.body; // Assuming you send the newStatus and message in the request body

  try {
    const order = await Order.findOne({ orderId, userId });

    if (!order) {
      return res.status(404).json({ message: "Order not found" });
    }
    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Delivery Address Update",
      descriptions: `Delivery Address of order id <strong>${order?.orderId}</strong> updated from <strong>${order?.deliveryAddress}</strong> to <strong>${deliveryAddress}</strong>`,
    });

    const addressChanges = [
      { field: "name", label: "Customer name", from: order.name, to: name },
      { field: "phoneNumber", label: "Phone number", from: order.phoneNumber, to: phoneNumber },
      { field: "deliveryAddress", label: "Delivery address", from: order.deliveryAddress, to: deliveryAddress },
      { field: "note", label: "Note", from: order.notes?.[0]?.message, to: order.notes?.length ? note : order.notes?.[0]?.message },
    ]
      .map((change) => ({ ...change, from: String(change.from ?? ""), to: String(change.to ?? "") }))
      .filter((change) => change.from.trim() !== change.to.trim());
    if (addressChanges.length) {
      await createAdminNotification({
        type: "order_updated",
        severity: addressChanges.some((c) => c.field !== "note") ? "warning" : "info",
        title: "Order customer details changed",
        message: `${req.body.user?.name ?? "An admin"} changed ${addressChanges.map((c) => c.label.toLowerCase()).join(", ")} on order ${order.orderId}.`,
        entityType: "order",
        entityId: order.orderId,
        entityLabel: `Order ${order.orderId}`,
        link: `/orders/${order.orderId}`,
        actor: req.body.user,
        changes: addressChanges,
        meta: orderMeta(order),
      });
    }

    order.name = name;
    order.deliveryAddress = deliveryAddress;
    order.phoneNumber = phoneNumber;
    // Check if the 'note' array exists and has at least one object
    if (order.notes && order.notes.length > 0) {
      // Update the message of the first object in the 'note' array
      order.notes[0].message = note;
    }

    await order.save();

    return res.status(200).json({
      message: "Delivery address updated successfully",
      status: true,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

export const adminUpdateProductInOrder: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;
  const { orderId } = req.params;
  const { userId, productId } = req.body; // Assuming you send the newStatus and message in the request body

  try {
    const order = await Order.findOne({ orderId, userId });

    if (!order) {
      return res.status(404).json({ message: "Order not found" });
    }

    const deletedProduct = order?.products?.find(
      (single: OrderedProductType) => single.productId === productId
    );

    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Ordered Product Update",
      descriptions: `<strong>${deletedProduct?.name}</strong> removed from order id <strong>${order?.orderId}</strong>`,
    });

    if (deletedProduct) {
      await createAdminNotification({
        type: "order_updated",
        severity: "warning",
        title: "Product removed from order",
        message: `${req.body.user?.name ?? "An admin"} removed ${deletedProduct.name} (x${deletedProduct.quantity}) from order ${order.orderId}.`,
        entityType: "order",
        entityId: order.orderId,
        entityLabel: `Order ${order.orderId}`,
        link: `/orders/${order.orderId}`,
        actor: req.body.user,
        changes: [
          {
            field: "products",
            label: "Products",
            from: `${deletedProduct.name} x${deletedProduct.quantity}`,
            to: "Removed",
          },
          {
            field: "totalAmount",
            label: "Total amount",
            from: String(order.totalAmount ?? ""),
            to: String(Number(order.totalAmount ?? 0) - Number(deletedProduct.discountPrice) * Number(deletedProduct.quantity)),
          },
        ],
        meta: orderMeta(order),
      });
    }

    const remainingProducts = order?.products?.filter(
      (single: OrderedProductType) => single.productId !== productId
    );
    order.products = remainingProducts;
    order.isPreOrder = (remainingProducts ?? []).some(
      (item: any) => item?.isPreOrder,
    );
    order.productPrice =
      order.productPrice - deletedProduct.price * deletedProduct.quantity;
    order.discount =
      order.discount -
      (deletedProduct.price - deletedProduct.discountPrice) *
        deletedProduct.quantity;
    order.totalAmount =
      order.totalAmount -
      deletedProduct.discountPrice * deletedProduct.quantity;
    order.dueAmount =
      order.dueAmount - deletedProduct.discountPrice * deletedProduct.quantity;

    await order.save();
    await recalculateUserOrderStats(order.userId);

    const singleProduct = await Product.findOne({
      id: productId,
    });

    singleProduct.availableQuantity =
      singleProduct.availableQuantity + deletedProduct.quantity;
    singleProduct.totalSold = singleProduct.totalSold - deletedProduct.quantity;
    const userDetails = await Users.findOne({
      _id: userId,
    });

    await singleProduct.save();

    userDetails.totalOrderAmount =
      userDetails?.totalOrderAmount -
      deletedProduct.discountPrice * deletedProduct.quantity;
    userDetails.totalPendingOrderAmount =
      userDetails?.totalPendingOrderAmount -
      deletedProduct.discountPrice * deletedProduct.quantity;

    await userDetails.save();

    return res.status(200).json({
      message: "Delivery Cost added successfully",
      status: true,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

export const adminSendMessage: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;
  try {
    const messageData = {
      phoneNumber: "01XXXXXXXXX",
      message:
        "Thanks for your order on Bongoboti. Order id BGB-000111.",
      userId: tokenPayload?._id,
    };
    const response = await SendMessageToSingleNumber(messageData);
    return res.status(200).json({
      message: "Elit buzz Api",
      status: true,
      result: response.data,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

export const adminGenerateBulkPdf: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;
  try {
    const fakeArray: any = [];
    const productPromises = (req.body.orderIds || []).map(
      async (product: any) => {
        const singleProduct: SingleProductType = await Order.findOne({
          orderId: product,
        });
        fakeArray.push(singleProduct);
      }
    );

    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Generate bulk Pdf",
      descriptions: `Generated PDF of <strong>${req?.body?.orderIds?.length}</strong> order`,
    });

    await Promise.all(productPromises);

    await BulkPdf.deleteMany({});

    const pdf = new BulkPdf({ orders: fakeArray });
    await pdf.save();
    return res.status(200).json({
      message: "Saved",
      status: true,
      result: fakeArray,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

export const adminGetBulkPdf: RequestHandler = async (req, res) => {
  try {
    const pdfs = await BulkPdf.find();
    return res.status(200).json({
      message: "Generated bulk pdf",
      status: true,
      results: pdfs,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

export const adminAddNoteToOrder: RequestHandler = async (req, res) => {
  const { orderId } = req.params;
  const { note } = req.body;
  try {
    // Find the order by orderId and push the new note into the notes array
    const updatedOrder = await Order.findOneAndUpdate(
      { orderId }, // Find the order by orderId
      {
        $push: {
          notes: {
            name: note.name,
            message: note.message ?? "",
            time: new Date(),
          },
        }, // Add new note to notes array
      },
      { new: true } // Return the updated document
    );

    if (!updatedOrder) {
      throw new Error("Order not found");
    }

    return res.status(200).json({
      message: "Note Added Successfully",
      status: true,
      result: note,
    });
  } catch (error) {
    console.error("Error adding note to order:", error);
    throw error;
  }
};

export const getOrderStatusSummary: RequestHandler = async (req, res) => {
  try {
    const summary = await Order.aggregate([
      {
        $group: {
          _id: "$orderStatus",
          count: { $sum: 1 },
          amount: { $sum: "$totalAmount" }, // Assuming totalAmount is the field storing order price
        },
      },
      {
        $project: {
          _id: 0,
          status: "$_id",
          count: 1,
          amount: 1,
        },
      },
      { $sort: { count: -1 } }, // Sort by highest count first
    ]);

    return res.status(200).json({
      message: "Order summary retrieved successfully",
      success: true,
      data: summary,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

export const adminUpdateOrderItems: RequestHandler = async (req, res) => {
  const { userId, adminDiscount, paidAmount } = req.body;
  const { orderId } = req.params;

  try {
    const currentOrder = await Order.findOne({
      orderId,
    });
    const products: any[] = [];
    const deliveryCharge = currentOrder?.deliveryCharge;
    // Offer discounts granted at checkout stay with the order when items change.
    const offerDiscount = Number(currentOrder?.offerDiscount ?? 0);
    let productPrice = 0;
    let discount = 0;

    const productPromises = (req.body.products || []).map(
      async (product: any) => {
        const singleProduct: SingleProductType = await Product.findOne({
          id: product.id,
        });

        productPrice += singleProduct?.price * product.quantity;
        discount +=
          (singleProduct?.price - singleProduct?.discountPrice) *
          product?.quantity;

        const filtered = {
          productId: singleProduct?.id,
          name: singleProduct?.name,
          size: singleProduct?.size,
          brand: singleProduct?.brand,
          price: singleProduct?.price,
          discountPrice: singleProduct?.discountPrice,
          buyingPrice: singleProduct?.buyingPrice,
          category: singleProduct?.productCategory,
          quantity: product?.quantity,
          image: singleProduct?.mainImageUrl,
          isPreOrder: Boolean(singleProduct?.isPreOrder),
        };
        products.push(filtered);

        await Product.findOneAndUpdate(
          { id: product?.productId },
          {
            $set: {
              availableQuantity:
                Number(singleProduct?.availableQuantity) -
                Number(product?.quantity),
              totalSold:
                Number(singleProduct?.totalSold) + Number(product?.quantity),
            },
          },
          { new: true }
        );
      }
    );

    await Promise.all(productPromises);

    // Keep a referral discount (re-worked at the same % on the new items) and
    // any points the customer already spent on this order.
    const referralDiscount =
      Number(currentOrder?.referralDiscount ?? 0) > 0
        ? percentOf(
            productPrice - discount - offerDiscount,
            REFERRAL_DISCOUNT_PERCENT
          )
        : 0;
    const pointsRedeemed = Number(currentOrder?.pointsRedeemed ?? 0);

    const totalPriceAmount =
      productPrice +
      deliveryCharge -
      discount -
      offerDiscount -
      Number(adminDiscount ? adminDiscount : 0) -
      referralDiscount -
      pointsRedeemed;

    const updatedOrderData = {
      productPrice: productPrice,
      discount: discount,
      couponDiscount: 0,
      totalAmount: totalPriceAmount,
      dueAmount: Number(totalPriceAmount) - Number(paidAmount ? paidAmount : 0),
      deliveryCharge: deliveryCharge,
      paidAmount: paidAmount ?? 0,
      orderId: orderId,
      userId: userId,
      products: products,
      isPreOrder: products.some((item: any) => item?.isPreOrder),
      adminDiscount: adminDiscount ?? 0,
      referralDiscount,
    };

    const updatedOrder = await Order.findOneAndUpdate(
      { orderId: orderId },
      {
        $set: updatedOrderData,
      },
      { new: true }
    );

    await recalculateUserOrderStats(updatedOrder?.userId ?? userId);

    const itemChanges = describeOrderItemChanges(
      currentOrder?.products ?? [],
      products,
    );
    const moneyChanges = [
      { field: "totalAmount", label: "Total amount", from: currentOrder?.totalAmount, to: updatedOrderData.totalAmount },
      { field: "adminDiscount", label: "Admin discount", from: currentOrder?.adminDiscount ?? 0, to: updatedOrderData.adminDiscount },
      { field: "paidAmount", label: "Paid amount", from: currentOrder?.paidAmount ?? 0, to: updatedOrderData.paidAmount },
    ]
      .filter((change) => Number(change.from ?? 0) !== Number(change.to ?? 0))
      .map((change) => ({ ...change, from: String(change.from ?? 0), to: String(change.to ?? 0) }));
    const orderChanges = [...itemChanges, ...moneyChanges];
    if (orderChanges.length) {
      await AddNewHistory({
        userId: req.body.tokenPayload?._id,
        title: "Order Items Update",
        descriptions: `Order id <strong>${orderId}</strong> items updated:<ul>${orderChanges
          .map((c) => `<li><strong>${c.label}</strong>: ${c.from} → ${c.to}</li>`)
          .join("")}</ul>`,
      });
      await createAdminNotification({
        type: "order_updated",
        severity: "warning",
        title: "Order items changed",
        message: `${req.body.user?.name ?? "An admin"} edited the items of order ${orderId} (${orderChanges.length} change${orderChanges.length === 1 ? "" : "s"}).`,
        entityType: "order",
        entityId: orderId,
        entityLabel: `Order ${orderId}`,
        link: `/orders/${orderId}`,
        actor: req.body.user,
        changes: orderChanges,
        meta: orderMeta(updatedOrder ?? currentOrder),
      });
    }

    res.status(200).json({
      message: "Order Updated successfully",
      result: updatedOrder,
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to update order", error: error.message });
  }
};
