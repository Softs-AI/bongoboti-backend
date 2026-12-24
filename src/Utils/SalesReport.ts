import moment from "moment-timezone";
import Order from "../Models/OrderModel";
import { RETURN_STATUSES } from "./OrderSummeryCalculate";

/** GMT+6, Dhaka. The Etc zones carry the opposite sign. */
export const REPORT_TIMEZONE = "Etc/GMT-6";
const MONGO_TIMEZONE = "+06:00";

/** What `lineProfit` needs besides the lines themselves. */
export const ORDER_DISCOUNT_FIELDS =
  "offerDiscount couponDiscount adminDiscount referralDiscount pointsRedeemed";

/**
 * The sales reports are added up by MongoDB, which sends back one small row
 * per period and status. Loading the orders themselves (with every product
 * line) made a month or a year take many seconds.
 */
interface SalesRow {
  _id: { period: string; status: string };
  orders: number;
  amount: number;
  units: number;
  profit: number;
}

const orZero = (field: string) => ({ $ifNull: [field, 0] });
const PRODUCTS = { $ifNull: ["$products", []] };

const sumOfLines = (value: any) => ({
  $sum: { $map: { input: PRODUCTS, as: "line", in: value } },
});
const quantity = orZero("$$line.quantity");
const sellingPrice = orZero("$$line.discountPrice");

const GOODS_TOTAL = sumOfLines({ $multiply: [sellingPrice, quantity] });
const ORDER_DISCOUNT = {
  $add: ORDER_DISCOUNT_FIELDS.split(" ").map((field) => orZero(`$${field}`)),
};

const PERIOD_FORMAT = { day: "%Y-%m-%d", month: "%Y-%m" } as const;

/** Orders, sales, units and profit per day or month, split by status. */
export const getSalesRows = (
  start: Date,
  end: Date,
  unit: keyof typeof PERIOD_FORMAT = "day",
): Promise<SalesRow[]> =>
  Order.aggregate([
    { $match: { createdAt: { $gte: start, $lte: end } } },
    {
      $project: {
        orderStatus: 1,
        totalAmount: 1,
        period: {
          $dateToString: {
            date: "$createdAt",
            format: PERIOD_FORMAT[unit],
            timezone: MONGO_TIMEZONE,
          },
        },
        units: sumOfLines(quantity),
        goods: GOODS_TOTAL,
        discount: ORDER_DISCOUNT,
        margin: sumOfLines({
          $multiply: [
            { $subtract: [sellingPrice, orZero("$$line.buyingPrice")] },
            quantity,
          ],
        }),
      },
    },
    {
      $group: {
        _id: { period: "$period", status: "$orderStatus" },
        orders: { $sum: 1 },
        amount: { $sum: "$totalAmount" },
        units: { $sum: "$units" },
        // Same rule as `orderProfit`: the margin, less the order's discounts.
        profit: {
          $sum: {
            $subtract: [
              "$margin",
              { $cond: [{ $gt: ["$goods", 0] }, "$discount", 0] },
            ],
          },
        },
      },
    },
  ]);

/** Same figures as `calculateMetricsForDate`, from rows instead of orders. */
export const metricsFromRows = (rows: SalesRow[]) => {
  const metrics = {
    totalOrderCount: 0,
    totalOrderAmount: 0,
    cancelledOrderCount: 0,
    cancelledOrderAmount: 0,
    deliveredOrderCount: 0,
    deliveredOrderAmount: 0,
    refundedOrderCount: 0,
    refundedOrderAmount: 0,
    inProgressOrderCount: 0,
    inProgressOrderAmount: 0,
    pendingOrderCount: 0,
    pendingOrderAmount: 0,
  };

  rows.forEach(({ _id: { status }, orders, amount }) => {
    const bucket =
      status === "Pending"
        ? "pending"
        : status === "Cancelled"
          ? "cancelled"
          : status === "Delivered"
            ? "delivered"
            : RETURN_STATUSES.includes(status)
              ? "refunded"
              : "inProgress";
    metrics.totalOrderCount += orders;
    metrics.totalOrderAmount += amount;
    metrics[`${bucket}OrderCount`] += orders;
    metrics[`${bucket}OrderAmount`] += amount;
  });
  return metrics;
};

/** Units ordered, and units and profit of the orders counted as delivered. */
export const productTotalsFromRows = (
  rows: SalesRow[],
  deliveredStatuses: string[] = ["Delivered", "Confirmed"],
) => {
  const totals = {
    totalOrderedProducts: 0,
    totalDeliveredProducts: 0,
    totalProfitOnDeliveredProducts: 0,
  };
  rows.forEach(({ _id: { status }, units, profit }) => {
    totals.totalOrderedProducts += units;
    if (deliveredStatuses.includes(status)) {
      totals.totalDeliveredProducts += units;
      totals.totalProfitOnDeliveredProducts += profit;
    }
  });
  return totals;
};

const groupByPeriod = (rows: SalesRow[]) => {
  const periods = new Map<string, SalesRow[]>();
  rows.forEach((row) => {
    const period = periods.get(row._id.period);
    if (period) period.push(row);
    else periods.set(row._id.period, [row]);
  });
  return periods;
};

/** One entry per day from `start` to `end`, days without orders included. */
export const dailyMetrics = (
  rows: SalesRow[],
  start: moment.Moment,
  end: moment.Moment,
) => {
  const periods = groupByPeriod(rows);
  const dayCount = end.diff(start, "days") + 1;
  return Array.from({ length: dayCount }, (_, index) => {
    const day = start.clone().add(index, "days");
    return {
      day,
      metrics: metricsFromRows(periods.get(day.format("YYYY-MM-DD")) ?? []),
    };
  });
};

/** The twelve months of a year. */
export const getYearReport = async (year: number) => {
  const start = moment.tz({ year, month: 0 }, REPORT_TIMEZONE).startOf("year");
  const rows = await getSalesRows(
    start.toDate(),
    start.clone().endOf("year").toDate(),
    "month",
  );
  const periods = groupByPeriod(rows);
  return Array.from({ length: 12 }, (_, index) => {
    const month = start.clone().add(index, "months");
    const monthRows = periods.get(month.format("YYYY-MM")) ?? [];
    return {
      month: month.format("MMMM YYYY"),
      ...metricsFromRows(monthRows),
      ...productTotalsFromRows(monthRows),
    };
  });
};

/** Sales per category, with its products (each size apart), best sellers first. */
export const getCategorySales = async (match: Record<string, any>) => {
  const rows = await Order.aggregate([
    { $match: match },
    // Oldest first, so a product shows its latest price and picture.
    { $sort: { createdAt: 1 } },
    {
      $project: {
        "products.productId": 1,
        "products.name": 1,
        "products.variantLabel": 1,
        "products.category": 1,
        "products.image": 1,
        "products.price": 1,
        "products.discountPrice": 1,
        "products.buyingPrice": 1,
        "products.quantity": 1,
        goods: GOODS_TOTAL,
        discount: ORDER_DISCOUNT,
      },
    },
    { $unwind: "$products" },
    {
      $project: {
        products: 1,
        quantity: orZero("$products.quantity"),
        // This line's part of the order's discounts, as in `lineProfit`.
        discountShare: {
          $cond: [
            { $gt: ["$goods", 0] },
            {
              $divide: [
                {
                  $multiply: [
                    "$discount",
                    orZero("$products.discountPrice"),
                    orZero("$products.quantity"),
                  ],
                },
                "$goods",
              ],
            },
            0,
          ],
        },
      },
    },
    {
      $group: {
        _id: {
          category: "$products.category",
          name: "$products.name",
          variantLabel: "$products.variantLabel",
          productId: "$products.productId",
        },
        totalQuantity: { $sum: "$quantity" },
        totalRevenue: {
          $sum: { $multiply: [orZero("$products.price"), "$quantity"] },
        },
        totalDiscountedRevenue: {
          $sum: { $multiply: [orZero("$products.discountPrice"), "$quantity"] },
        },
        totalProfit: {
          $sum: {
            $subtract: [
              {
                $multiply: [
                  {
                    $subtract: [
                      orZero("$products.discountPrice"),
                      orZero("$products.buyingPrice"),
                    ],
                  },
                  "$quantity",
                ],
              },
              "$discountShare",
            ],
          },
        },
        price: { $last: "$products.discountPrice" },
        image: { $last: "$products.image" },
      },
    },
    { $sort: { totalQuantity: -1, "_id.name": 1, "_id.variantLabel": 1 } },
  ]);

  const categories = new Map<string, any>();
  rows.forEach(({ _id: { category, ...product }, ...figures }: any) => {
    let entry = categories.get(category);
    if (!entry) {
      entry = {
        category,
        totalQuantity: 0,
        totalRevenue: 0,
        totalDiscountedRevenue: 0,
        totalProfit: 0,
        products: [],
      };
      categories.set(category, entry);
    }
    entry.totalQuantity += figures.totalQuantity;
    entry.totalRevenue += figures.totalRevenue;
    entry.totalDiscountedRevenue += figures.totalDiscountedRevenue;
    entry.totalProfit += figures.totalProfit;
    entry.products.push({ ...product, ...figures });
  });
  return [...categories.values()].sort(
    (a, b) => b.totalQuantity - a.totalQuantity,
  );
};
