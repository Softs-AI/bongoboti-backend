import moment from "moment-timezone";
import { OrderedProductType, OrderType } from "../Models/OrderModel";

/** Order statuses counted as "Returned" in the reports. */
export const RETURN_STATUSES = [
  "Return",
  "Paid Return",
  "Refunded",
  "Delivery Failed",
];

// Define a function to calculate metrics for orders on a specific date
export const calculateMetricsForDate = (ordersForDate: any[]) => {
  const totalOrderCount: number = ordersForDate.length;
  const totalOrderAmount: number = ordersForDate.reduce(
    (acc: number, order: any) => acc + order.totalAmount,
    0
  );
  const pendingOrderCount: number = ordersForDate.filter(
    (order: any) => order?.orderStatus === "Pending"
  ).length;
  const pendingOrderAmount: number = ordersForDate
    .filter((order: any) => order?.orderStatus === "Pending")
    .reduce((acc: number, order: any) => acc + order.totalAmount, 0);
  const cancelledOrderCount: number = ordersForDate.filter(
    (order: any) => order?.orderStatus === "Cancelled"
  ).length;
  const cancelledOrderAmount: number = ordersForDate
    .filter((order: any) => order?.orderStatus === "Cancelled")
    .reduce((acc: number, order: any) => acc + order.totalAmount, 0);
  const deliveredOrderCount: number = ordersForDate.filter(
    (order: any) => order?.orderStatus === "Delivered"
  ).length;
  const deliveredOrderAmount: number = ordersForDate
    .filter((order: any) => order?.orderStatus === "Delivered")
    .reduce((acc: number, order: any) => acc + order.totalAmount, 0);
  // "Returned" covers every way an order comes back: courier returns
  // ("Return", "Paid Return"), failed deliveries and refunds.
  const isReturned = (order: any) =>
    RETURN_STATUSES.includes(order?.orderStatus);
  const refundedOrderCount: number = ordersForDate.filter(isReturned).length;
  const refundedOrderAmount: number = ordersForDate
    .filter(isReturned)
    .reduce((acc: number, order: any) => acc + order.totalAmount, 0);
  const inProgressOrderCount: number = ordersForDate.filter(
    (order: any) =>
      order?.orderStatus !== "Pending" &&
      order?.orderStatus !== "Cancelled" &&
      order?.orderStatus !== "Delivered" &&
      !isReturned(order)
  ).length;
  const inProgressOrderAmount: number = ordersForDate
    .filter(
      (order: any) =>
        order?.orderStatus !== "Pending" &&
        order?.orderStatus !== "Cancelled" &&
        order?.orderStatus !== "Delivered" &&
        !isReturned(order)
    )
    .reduce((acc: number, order: any) => acc + order.totalAmount, 0);

  return {
    totalOrderCount,
    totalOrderAmount,
    cancelledOrderCount,
    cancelledOrderAmount,
    deliveredOrderCount,
    deliveredOrderAmount,
    refundedOrderCount,
    refundedOrderAmount,
    inProgressOrderCount,
    inProgressOrderAmount,
    pendingOrderCount,
    pendingOrderAmount,
  };
};

const formatHour = (h: number) => {
  const hour = h % 24;
  const suffix = hour >= 12 ? "PM" : "AM";
  const formatted = hour % 12 === 0 ? 12 : hour % 12;
  return `${formatted}${suffix}`;
};

export const getHourlyBreakdownFromOrders = (orders: OrderType[]) => {
  const timezone = "Asia/Dhaka";

  const hours = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    range: `${formatHour(hour)}-${formatHour(hour + 1)}`,
    totalOrders: 0,
    totalProducts: 0,
    totalRevenue: 0, // money received (paidAmount)
    totalSales: 0, // value of all orders placed (totalAmount), cancelled included
    cancelledSales: 0, // the cancelled part of totalSales
  }));

  orders.forEach((order) => {
    // if (order.orderStatus === "Cancelled") return; // enable to get actual orders without cancel

    // Convert order time to Bangladesh timezone
    const hour = moment(order.createdAt).tz(timezone).hour();

    const bucket = hours[hour];

    bucket.totalOrders += 1;
    bucket.totalRevenue += Number(order.paidAmount ?? 0);
    bucket.totalSales += Number(order.totalAmount ?? 0);
    if (order.orderStatus === "Cancelled") {
      bucket.cancelledSales += Number(order.totalAmount ?? 0);
    }

    order.products.forEach((product: OrderedProductType) => {
      bucket.totalProducts += product.quantity;
    });
  });

  return hours;
};
