import { RequestHandler } from "express";
import moment from "moment-timezone";
import AdvancePayment from "../Models/AdvancePaymentModel";
import Cart from "../Models/CardModel";
import Order from "../Models/OrderModel";
import Product from "../Models/ProductsModel";
import SearchQuery from "../Models/SearchQueryModel";
import Users from "../Models/UserModels";
import VisitorEvent from "../Models/VisitorEventModel";
import Wishlist from "../Models/WishlistModels";
import {
  buildInsightPeriod,
  buildSalesTrend,
  calculateOrderTotals,
  calculateSoldLines,
  groupOrders,
  INSIGHT_RANGES,
  InsightRange,
  rowsBetween,
} from "../Utils/DashboardInsights";
import { calculateMetricsForDate } from "../Utils/OrderSummeryCalculate";
import { LOW_STOCK_THRESHOLD } from "./AdminProductController";

const TIMEZONE = "Asia/Dhaka";
const TOP_LIMIT = 6;
/** Logged when the shop sends an empty search box; nobody typed these. */
const NOT_A_SEARCH = ["", "undefined", "null"];

/**
 * Sales, products, customers and searches of one period against the one
 * before it. ?range=today|7d|30d|3m
 */
export const getSalesInsights: RequestHandler = async (req, res) => {
  try {
    const range = (req.query.range ?? "30d") as InsightRange;
    if (!INSIGHT_RANGES.includes(range)) {
      return res.status(400).json({
        success: false,
        message: `range must be one of ${INSIGHT_RANGES.join(", ")}`,
      });
    }

    const { from, to, previousFrom, previousTo, buckets } =
      buildInsightPeriod(range);
    const searchesInPeriod = {
      createdAt: { $gte: from, $lte: to },
      normalizedQuery: { $nin: NOT_A_SEARCH },
    };

    const [orders, customers, searchTotals, topSearches] = await Promise.all([
      Order.find({ createdAt: { $gte: previousFrom, $lte: to } })
        .select(
          "createdAt orderStatus totalAmount paidAmount offerDiscount couponDiscount adminDiscount referralDiscount pointsRedeemed userId district paymentMethod customerSource products.productId products.name products.image products.category products.quantity products.price products.discountPrice products.buyingPrice",
        )
        .lean(),
      Users.find({
        role: "user",
        createdAt: { $gte: previousFrom, $lte: to },
      })
        .select("createdAt")
        .lean(),
      SearchQuery.aggregate([
        { $match: searchesInPeriod },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            noResult: { $sum: { $cond: ["$hasResults", 0, 1] } },
          },
        },
      ]),
      SearchQuery.aggregate([
        { $match: searchesInPeriod },
        {
          $group: {
            _id: "$normalizedQuery",
            query: { $first: "$query" },
            count: { $sum: 1 },
            noResult: { $sum: { $cond: ["$hasResults", 0, 1] } },
          },
        },
        { $sort: { count: -1, _id: 1 } },
        { $limit: TOP_LIMIT },
        { $project: { _id: 0, query: 1, count: 1, noResult: 1 } },
      ]),
    ]);

    const current: any[] = rowsBetween(orders as any[], from, to);
    const previous: any[] = rowsBetween(
      orders as any[],
      previousFrom,
      previousTo,
    );
    const newCustomers: any[] = rowsBetween(customers as any[], from, to);

    // Everyone who ordered now, split by whether they had ordered before.
    const buyerIds = [
      ...new Set(
        current.filter((order) => order.userId).map((order) => String(order.userId)),
      ),
    ];
    const returning = buyerIds.length
      ? (
          await Order.distinct("userId", {
            userId: { $in: buyerIds },
            createdAt: { $lt: from },
          })
        ).length
      : 0;

    const sold = calculateSoldLines(current);
    const totals = calculateOrderTotals(current);
    const previousTotals = calculateOrderTotals(previous);
    // Only a super admin sees profit itself; others see how it moved.
    const isSuperAdmin = req.body.user?.role === "super-admin";

    return res.status(200).json({
      success: true,
      message: "Sales insights retrieved successfully",
      result: {
        range,
        from,
        to,
        previousFrom,
        previousTo,
        current: calculateMetricsForDate(current),
        previous: calculateMetricsForDate(previous),
        products: { current: totals.products, previous: previousTotals.products },
        received: { current: totals.received, previous: previousTotals.received },
        profit: {
          difference: totals.profit - previousTotals.profit,
          ...(isSuperAdmin
            ? { current: totals.profit, previous: previousTotals.profit }
            : {}),
        },
        trend: buildSalesTrend(buckets, current, previous, newCustomers),
        topProducts: sold.products.slice(0, TOP_LIMIT),
        categories: sold.categories,
        sources: groupOrders(current, (order) => order.customerSource),
        payments: groupOrders(current, (order) => order.paymentMethod),
        districts: groupOrders(current, (order) => order.district),
        customers: {
          new: newCustomers.length,
          previousNew: rowsBetween(customers as any[], previousFrom, previousTo)
            .length,
          buyers: buyerIds.length,
          returningBuyers: returning,
        },
        searches: {
          total: searchTotals[0]?.total ?? 0,
          noResult: searchTotals[0]?.noResult ?? 0,
          top: topSearches,
        },
      },
    });
  } catch (error) {
    console.error(error);
    return res
      .status(500)
      .json({ success: false, message: "Internal server error" });
  }
};

/** Products most customers have saved in a cart or wishlist right now. */
const mostSavedProducts = (model: any) =>
  model.aggregate([
    { $group: { _id: { product: "$productId", user: "$userId" } } },
    { $group: { _id: "$_id.product", customers: { $sum: 1 } } },
    { $sort: { customers: -1, _id: 1 } },
    { $limit: TOP_LIMIT },
    {
      $lookup: {
        from: Product.collection.name,
        localField: "_id",
        foreignField: "_id",
        as: "product",
      },
    },
    // A deleted product leaves its cart rows behind.
    { $unwind: "$product" },
    {
      $project: {
        _id: 0,
        id: "$product.id",
        name: "$product.name",
        image: "$product.mainImageUrl",
        stock: "$product.availableQuantity",
        customers: 1,
      },
    },
  ]);

/** How the shop stands now: visitors of the last seven days, stock, open work. */
export const getStoreInsights: RequestHandler = async (req, res) => {
  try {
    // Visitor events are deleted after seven days, so today and the six days
    // before it are all that is ever complete.
    const firstDay = moment.tz(TIMEZONE).startOf("day").subtract(6, "days");
    const inWeek = { createdAt: { $gte: firstDay.toDate() } };
    const quantity = { $ifNull: ["$availableQuantity", 0] };

    const [
      dailyVisitors,
      steps,
      devices,
      stock,
      lowStock,
      inCarts,
      inWishlists,
      refundRequests,
      paymentsToCheck,
      ordersToBook,
    ] = await Promise.all([
      VisitorEvent.aggregate([
        { $match: inWeek },
        {
          $group: {
            _id: {
              day: {
                $dateToString: {
                  format: "%Y-%m-%d",
                  date: "$createdAt",
                  timezone: TIMEZONE,
                },
              },
              session: "$sessionId",
            },
            views: { $sum: { $cond: [{ $eq: ["$type", "page_view"] }, 1, 0] } },
          },
        },
        {
          $group: {
            _id: "$_id.day",
            visitors: { $sum: 1 },
            views: { $sum: "$views" },
          },
        },
      ]),
      VisitorEvent.aggregate([
        { $match: inWeek },
        { $group: { _id: { type: "$type", session: "$sessionId" } } },
        { $group: { _id: "$_id.type", visitors: { $sum: 1 } } },
      ]),
      VisitorEvent.aggregate([
        { $match: inWeek },
        { $group: { _id: "$sessionId", device: { $first: "$device" } } },
        { $group: { _id: "$device", visitors: { $sum: 1 } } },
        { $sort: { visitors: -1 } },
        { $project: { _id: 0, name: "$_id", visitors: 1 } },
      ]),
      Product.aggregate([
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            inStock: {
              $sum: { $cond: [{ $gte: [quantity, LOW_STOCK_THRESHOLD] }, 1, 0] },
            },
            outOfStock: { $sum: { $cond: [{ $lte: [quantity, 0] }, 1, 0] } },
            units: { $sum: { $max: [quantity, 0] } },
          },
        },
      ]),
      Product.find({
        isAvailable: true,
        availableQuantity: { $gt: 0, $lt: LOW_STOCK_THRESHOLD },
      })
        .sort({ availableQuantity: 1, totalSold: -1 })
        .limit(5)
        .select("id name mainImageUrl availableQuantity")
        .lean(),
      mostSavedProducts(Cart),
      mostSavedProducts(Wishlist),
      Order.countDocuments({ orderStatus: "Refund Request" }),
      AdvancePayment.countDocuments({ status: "pending" }),
      Order.countDocuments({
        orderStatus: "Confirmed",
        courierTracking: { $in: ["", null] },
      }),
    ]);

    const byDay = new Map(dailyVisitors.map((row: any) => [row._id, row]));
    const visitors = Array.from({ length: 7 }, (_, index) => {
      const day = firstDay.clone().add(index, "days");
      const row: any = byDay.get(day.format("YYYY-MM-DD"));
      return {
        label: day.format("ddd"),
        title: day.format("ddd, D MMM YYYY"),
        visitors: row?.visitors ?? 0,
        views: row?.views ?? 0,
      };
    });
    const reached = (type: string) =>
      steps.find((step: any) => step._id === type)?.visitors ?? 0;
    const totals = stock[0] ?? { total: 0, inStock: 0, outOfStock: 0, units: 0 };

    return res.status(200).json({
      success: true,
      message: "Store insights retrieved successfully",
      result: {
        visitors,
        funnel: {
          visitors: devices.reduce(
            (sum: number, device: any) => sum + device.visitors,
            0,
          ),
          addedToCart: reached("add_to_cart"),
          checkout: reached("checkout"),
          ordered: reached("order_placed"),
        },
        devices,
        stock: {
          total: totals.total,
          inStock: totals.inStock,
          lowStock: totals.total - totals.inStock - totals.outOfStock,
          outOfStock: totals.outOfStock,
          units: totals.units,
          lowStockThreshold: LOW_STOCK_THRESHOLD,
          runningLow: lowStock.map((product: any) => ({
            id: product.id,
            name: product.name,
            image: product.mainImageUrl,
            stock: product.availableQuantity,
          })),
        },
        inCarts,
        inWishlists,
        openWork: { refundRequests, paymentsToCheck, ordersToBook },
      },
    });
  } catch (error) {
    console.error(error);
    return res
      .status(500)
      .json({ success: false, message: "Internal server error" });
  }
};
