import moment from "moment-timezone";
import { lineProfit } from "./OrderProfit";
import { calculateMetricsForDate } from "./OrderSummeryCalculate";

const TIMEZONE = "Asia/Dhaka";

export const INSIGHT_RANGES = ["today", "7d", "30d", "3m"] as const;
export type InsightRange = (typeof INSIGHT_RANGES)[number];

export interface InsightBucket {
  label: string;
  /** Full name of the span, for the tooltip. */
  title: string;
  start: Date;
  end: Date;
  previousStart: Date;
  previousEnd: Date;
}

/** Length of a range and of one point on its chart. */
const RANGE_SHAPE = {
  today: { length: 24, step: 1, unit: "hours" },
  "7d": { length: 7, step: 1, unit: "days" },
  "30d": { length: 30, step: 1, unit: "days" },
  // 13 whole weeks, so every point covers the same seven days.
  "3m": { length: 91, step: 7, unit: "days" },
} as const;

const describeBucket = (
  range: InsightRange,
  start: moment.Moment,
  end: moment.Moment,
) => {
  switch (range) {
    case "today":
      return {
        label: start.format("h A"),
        title: `${start.format("h A")} – ${end.format("h A")}`,
      };
    case "3m":
      return {
        label: start.format("D MMM"),
        title: `${start.format("D MMM")} – ${end
          .clone()
          .subtract(1, "day")
          .format("D MMM YYYY")}`,
      };
    default:
      return {
        label: start.format(range === "7d" ? "ddd" : "D MMM"),
        title: start.format("ddd, D MMM YYYY"),
      };
  }
};

/**
 * Splits a range into the points of a chart (hours, days or weeks) and pairs
 * each with the same span one period earlier. Both periods stop at the same
 * moment, so a half-finished day is never compared with a full one.
 */
export const buildInsightPeriod = (range: InsightRange, now = new Date()) => {
  const { length, step, unit } = RANGE_SHAPE[range];
  const today = moment.tz(now, TIMEZONE).startOf("day");
  const from =
    range === "today" ? today : today.clone().subtract(length - 1, "days");
  const shiftBack = (date: moment.Moment) =>
    date.clone().subtract(length, unit);

  const buckets: InsightBucket[] = [];
  for (let offset = 0; offset < length; offset += step) {
    const start = from.clone().add(offset, unit);
    const end = start.clone().add(step, unit);
    buckets.push({
      ...describeBucket(range, start, end),
      start: start.toDate(),
      end: end.toDate(),
      previousStart: shiftBack(start).toDate(),
      previousEnd: shiftBack(end).toDate(),
    });
  }

  return {
    from: from.toDate(),
    to: now,
    previousFrom: shiftBack(from).toDate(),
    previousTo: shiftBack(moment.tz(now, TIMEZONE)).toDate(),
    buckets,
  };
};

const isWithin = (value: Date | string | undefined, from: Date, to: Date) => {
  const time = new Date(value ?? 0).getTime();
  return time >= from.getTime() && time < to.getTime();
};

/** Rows of a period, with the ones after its closing moment left out. */
export const rowsBetween = <T extends { createdAt?: Date | string }>(
  rows: T[],
  from: Date,
  to: Date,
) => rows.filter((row) => isWithin(row.createdAt, from, to));

/** Adds up order count and value per name, largest value first. */
export const groupOrders = (
  orders: any[],
  nameOf: (order: any) => string | undefined,
) => {
  const groups = new Map<string, { name: string; count: number; amount: number }>();
  orders.forEach((order) => {
    const name = nameOf(order)?.trim() || "Unknown";
    const key = name.toLowerCase();
    const group = groups.get(key) ?? { name, count: 0, amount: 0 };
    group.count += 1;
    group.amount += Number(order.totalAmount ?? 0);
    groups.set(key, group);
  });
  return [...groups.values()].sort(
    (a, b) => b.count - a.count || b.amount - a.amount,
  );
};

/** What sold, by product and by category. Cancelled orders sold nothing. */
export const calculateSoldLines = (orders: any[]) => {
  const products = new Map<string, any>();
  const categories = new Map<string, { name: string; units: number; amount: number }>();

  orders.forEach((order) => {
    if (order.orderStatus === "Cancelled") return;
    (order.products ?? []).forEach((line: any) => {
      const units = Number(line.quantity ?? 0);
      const amount = Number(line.discountPrice || line.price || 0) * units;

      const product = products.get(line.productId) ?? {
        id: line.productId,
        name: line.name,
        image: line.image,
        units: 0,
        amount: 0,
      };
      product.units += units;
      product.amount += amount;
      products.set(line.productId, product);

      const name = line.category?.trim() || "Uncategorised";
      const category = categories.get(name) ?? { name, units: 0, amount: 0 };
      category.units += units;
      category.amount += amount;
      categories.set(name, category);
    });
  });

  const byUnits = (a: any, b: any) => b.units - a.units || b.amount - a.amount;
  return {
    products: [...products.values()].sort(byUnits),
    categories: [...categories.values()].sort(byUnits),
  };
};

/** Pieces ordered, profit on them and money received. */
export const calculateOrderTotals = (orders: any[]) => {
  const totals = { products: 0, profit: 0, received: 0 };
  orders.forEach((order) => {
    totals.received += Number(order.paidAmount ?? 0);
    if (order.orderStatus === "Cancelled") return;
    (order.products ?? []).forEach((line: any) => {
      totals.products += Number(line.quantity ?? 0);
      totals.profit += lineProfit(order, line);
    });
  });
  return totals;
};

export const buildSalesTrend = (
  buckets: InsightBucket[],
  current: any[],
  previous: any[],
  newCustomers: { createdAt?: Date | string }[],
) =>
  buckets.map((bucket) => {
    const now = calculateMetricsForDate(
      rowsBetween(current, bucket.start, bucket.end),
    );
    const before = calculateMetricsForDate(
      rowsBetween(previous, bucket.previousStart, bucket.previousEnd),
    );
    return {
      label: bucket.label,
      title: bucket.title,
      sales: now.totalOrderAmount,
      orders: now.totalOrderCount,
      previousSales: before.totalOrderAmount,
      previousOrders: before.totalOrderCount,
      newCustomers: rowsBetween(newCustomers, bucket.start, bucket.end).length,
    };
  });
