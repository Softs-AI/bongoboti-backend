import { lineProfit } from "../Utils/OrderProfit";
import { RequestHandler } from "express";
import moment from "moment-timezone";
import Order, { OrderType, OrderedProductType } from "../Models/OrderModel";
import { calculateMetricsForDate } from "../Utils/OrderSummeryCalculate";

const TIMEZONE = "Etc/GMT-6";

interface DailyBreakdown {
  date: string;
  label: string;
  totalOrderCount: number;
  totalOrderAmount: number;
  cancelledOrderCount: number;
  cancelledOrderAmount: number;
  deliveredOrderCount: number;
  deliveredOrderAmount: number;
  refundedOrderCount: number;
  refundedOrderAmount: number;
  inProgressOrderCount: number;
  inProgressOrderAmount: number;
  pendingOrderCount: number;
  pendingOrderAmount: number;
}

interface PeriodReport {
  startDate: string;
  endDate: string;
  label: string;
  dayCount: number;
  summary: ReturnType<typeof calculateMetricsForDate> & {
    totalOrderedProducts: number;
    totalDeliveredProducts: number;
    totalProfitOnDeliveredProducts: number;
    averageOrderValue: number;
  };
  report: DailyBreakdown[];
}

interface PeakPoint {
  dayIndex: number;
  label: string;
  date: string;
  totalOrderAmount: number;
  totalOrderCount: number;
}

// A period is compared against its counterpart day-by-day (day 1 vs day 1),
// not by calendar date, so ranges of unequal length still line up on the chart.
const buildPeriodReport = async (
  startDate: moment.Moment,
  endDate: moment.Moment
): Promise<PeriodReport> => {
  const orders: any = await Order.find({
    createdAt: { $gte: startDate.toDate(), $lte: endDate.toDate() },
  }).select("_id createdAt orderStatus products totalAmount");

  const dayCount = endDate.diff(startDate, "days") + 1;
  const report: DailyBreakdown[] = [];

  for (let i = 0; i < dayCount; i++) {
    const currentDate = moment(startDate).add(i, "days").startOf("day");
    const dateEnd = moment(currentDate).endOf("day");

    const ordersForDate: any = orders.filter((order: any) =>
      moment(order.createdAt).isBetween(currentDate, dateEnd, null, "[]")
    );

    report.push({
      date: currentDate.format("YYYY-MM-DD"),
      label: currentDate.format("D MMM YYYY"),
      ...calculateMetricsForDate(ordersForDate),
    });
  }

  const summary = calculateMetricsForDate(orders);

  let totalOrderedProducts = 0;
  let totalDeliveredProducts = 0;
  let totalProfitOnDeliveredProducts = 0;

  orders.forEach((order: OrderType) => {
    order.products.forEach((product: OrderedProductType) => {
      totalOrderedProducts += product.quantity;
      if (
        order.orderStatus === "Delivered" ||
        order.orderStatus === "Confirmed"
      ) {
        totalDeliveredProducts += product.quantity;
        totalProfitOnDeliveredProducts +=
          lineProfit(order, product);
      }
    });
  });

  return {
    startDate: startDate.format("YYYY-MM-DD"),
    endDate: endDate.format("YYYY-MM-DD"),
    label: `${startDate.format("D MMM")} - ${endDate.format("D MMM YYYY")}`,
    dayCount,
    summary: {
      ...summary,
      totalOrderedProducts,
      totalDeliveredProducts,
      totalProfitOnDeliveredProducts,
      averageOrderValue: summary.totalOrderCount
        ? summary.totalOrderAmount / summary.totalOrderCount
        : 0,
    },
    report,
  };
};

const buildChange = (current: number, previous: number) => {
  const difference = current - previous;
  // With no baseline any positive value is a 100% gain; 0 -> 0 stays flat.
  const percentage = previous === 0 ? (current === 0 ? 0 : 100) : (difference / previous) * 100;

  return {
    current,
    previous,
    difference,
    percentage: Number(percentage.toFixed(2)),
    direction: difference > 0 ? "up" : difference < 0 ? "down" : "flat",
  };
};

const findPeak = (report: DailyBreakdown[]): PeakPoint | null => {
  if (!report.length) return null;

  let peakIndex = 0;
  report.forEach((day, index) => {
    if (day.totalOrderAmount > report[peakIndex].totalOrderAmount) {
      peakIndex = index;
    }
  });

  return {
    dayIndex: peakIndex + 1,
    label: `Day ${peakIndex + 1}`,
    date: report[peakIndex].label,
    totalOrderAmount: report[peakIndex].totalOrderAmount,
    totalOrderCount: report[peakIndex].totalOrderCount,
  };
};

export const getOrdersComparisonReport: RequestHandler = async (req, res) => {
  try {
    const { current_start, current_end, compare_start, compare_end } =
      req.query;

    if (!current_start || !current_end) {
      return res.status(400).json({
        message: "Current period start date and end date are required",
        success: false,
      });
    }

    const currentStart = moment
      .tz(current_start as string, TIMEZONE)
      .startOf("day");
    const currentEnd = moment.tz(current_end as string, TIMEZONE).endOf("day");

    if (!currentStart.isValid() || !currentEnd.isValid()) {
      return res.status(400).json({
        message: "Invalid current period start date or end date",
        success: false,
      });
    }

    if (currentEnd.isBefore(currentStart)) {
      return res.status(400).json({
        message: "Current period end date cannot be before its start date",
        success: false,
      });
    }

    const currentDayCount = currentEnd.diff(currentStart, "days") + 1;

    // No compare range supplied means "use previous period": the block of the
    // same length that ends the day before the current period starts.
    let compareEndMoment = compare_end
      ? moment.tz(compare_end as string, TIMEZONE).endOf("day")
      : moment(currentStart).subtract(1, "day").endOf("day");
    let compareStartMoment = compare_start
      ? moment.tz(compare_start as string, TIMEZONE).startOf("day")
      : moment(compareEndMoment)
          .startOf("day")
          .subtract(currentDayCount - 1, "days");

    if (!compareStartMoment.isValid() || !compareEndMoment.isValid()) {
      return res.status(400).json({
        message: "Invalid compare period start date or end date",
        success: false,
      });
    }

    if (compareEndMoment.isBefore(compareStartMoment)) {
      return res.status(400).json({
        message: "Compare period end date cannot be before its start date",
        success: false,
      });
    }

    const [current, previous] = await Promise.all([
      buildPeriodReport(currentStart, currentEnd),
      buildPeriodReport(compareStartMoment, compareEndMoment),
    ]);

    const timelineLength = Math.max(
      current.report.length,
      previous.report.length
    );

    const timeline = Array.from({ length: timelineLength }, (_, index) => ({
      dayIndex: index + 1,
      label: `Day ${index + 1}`,
      current: current.report[index] ?? null,
      previous: previous.report[index] ?? null,
    }));

    return res.status(200).json({
      message: "Order comparison report retrieved successfully",
      result: {
        current,
        previous,
        timeline,
        peak: {
          current: findPeak(current.report),
          previous: findPeak(previous.report),
        },
        change: {
          totalOrderAmount: buildChange(
            current.summary.totalOrderAmount,
            previous.summary.totalOrderAmount
          ),
          totalOrderCount: buildChange(
            current.summary.totalOrderCount,
            previous.summary.totalOrderCount
          ),
          deliveredOrderAmount: buildChange(
            current.summary.deliveredOrderAmount,
            previous.summary.deliveredOrderAmount
          ),
          deliveredOrderCount: buildChange(
            current.summary.deliveredOrderCount,
            previous.summary.deliveredOrderCount
          ),
          cancelledOrderCount: buildChange(
            current.summary.cancelledOrderCount,
            previous.summary.cancelledOrderCount
          ),
          averageOrderValue: buildChange(
            current.summary.averageOrderValue,
            previous.summary.averageOrderValue
          ),
          totalOrderedProducts: buildChange(
            current.summary.totalOrderedProducts,
            previous.summary.totalOrderedProducts
          ),
          totalProfitOnDeliveredProducts: buildChange(
            current.summary.totalProfitOnDeliveredProducts,
            previous.summary.totalProfitOnDeliveredProducts
          ),
        },
      },
      success: true,
    });
  } catch (err: any) {
    console.error(err);
    res.status(500).json({ message: "Internal server error", success: false });
  }
};
