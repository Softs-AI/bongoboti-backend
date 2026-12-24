import { lineProfit } from "../Utils/OrderProfit";
import { RequestHandler } from "express";
import moment from "moment-timezone";
import Order, { OrderType, OrderedProductType } from "../Models/OrderModel";
import {
  calculateMetricsForDate,
  getHourlyBreakdownFromOrders,
} from "../Utils/OrderSummeryCalculate";
import {
  calculateCategoryAndBrandQuantities,
  calculateProductMetrics,
  calculateProductSizeBreakdown,
} from "../Utils/OrdersSummerGenerateFunction";
import {
  ORDER_DISCOUNT_FIELDS,
  REPORT_TIMEZONE,
  dailyMetrics,
  getCategorySales,
  getSalesRows,
  getYearReport,
  metricsFromRows,
  productTotalsFromRows,
} from "../Utils/SalesReport";

/** The lines of an order, without the fields no report uses. */
const PRODUCT_FIELDS =
  "products.productId products.name products.variantLabel products.image products.category products.brand products.quantity products.price products.discountPrice products.buyingPrice";

const REPORT_DAY_FORMAT = "dddd D MMMM YYYY";

export const getOrdersSummery: RequestHandler = async (req, res) => {
  try {
    /* const getTotalAmount = async (query = {}) => {
      const result = await Order.aggregate([
        { $match: query },
        { $group: { _id: null, totalAmount: { $sum: "$totalAmount" } } },
      ]);

      return result.length > 0 ? result[0].totalAmount : 0;
    }; */

    const orders: any = await Order.find()
      .select(
        `orderStatus totalAmount createdFrom customerSource ${ORDER_DISCOUNT_FIELDS} ${PRODUCT_FIELDS}`
      )
      .lean();
    const metrics = calculateMetricsForDate(orders);
    const categoriesAndBrandsQuantities =
      calculateCategoryAndBrandQuantities(orders);

    let totalOrderedProducts = 0;
    let totalDeliveredProducts = 0;
    let totalProfitOnDeliveredProducts = 0;

    orders.forEach((order: OrderType) => {
      order.products.forEach((product: OrderedProductType) => {
        totalOrderedProducts += product.quantity;
        if (order.orderStatus === "Delivered") {
          totalDeliveredProducts += product.quantity;
          const profit =
            lineProfit(order, product);
          totalProfitOnDeliveredProducts += profit;
        }
      });
    });

    /*  const totalAmount = await getTotalAmount();
    const pendingAmount = await getTotalAmount({ orderStatus: "Pending" });
    const cancelledAmount = await getTotalAmount({ orderStatus: "Cancelled" });
    const returnedAmount = await getTotalAmount({ orderStatus: "Refunded" });
    const deliveredAmount = await getTotalAmount({ orderStatus: "Delivered" }); */

    const summary = {
      /* totalOrders: await Order.countDocuments(),
      pendingOrders: await Order.countDocuments({ orderStatus: "Pending" }),
      cancelledOrders: await Order.countDocuments({ orderStatus: "Cancelled" }),
      returnedOrders: await Order.countDocuments({ orderStatus: "Refunded" }),
      deliveredOrders: await Order.countDocuments({ orderStatus: "Delivered" }),
      totalAmount,
      pendingAmount,
      cancelledAmount,
      returnedAmount,
      deliveredAmount, */
      ...metrics,
      totalOrderedProducts,
      totalDeliveredProducts,
      totalProfitOnDeliveredProducts,
    };
    return res.status(200).json({
      message: "Order summery retrieved successfully",
      result: {
        summery: summary,
        statistics: categoriesAndBrandsQuantities,
      },
      success: true,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

//merge this api with getOrdersSummery
/* export const getCategoryAndBrandWiseOrdersSummery: RequestHandler = async (
  req,
  res
) => {
  const { tokenPayload } = req.body;
  const userId = tokenPayload?._id;

  try {
    const orders = await Order.find();
    const categoriesAndBrandsQuantities =
      calculateCategoryAndBrandQuantities(orders);

    return res.status(200).json({
      message: "Category and brand wise Order summery retrieved successfully",
      result: categoriesAndBrandsQuantities,
      success: true,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
}; */

export const getTodaysOrderList: RequestHandler = async (req, res) => {
  const { date } = req.query;

  try {
    const timezone = "Etc/GMT-6";
    const parsedDate = moment.tz(date, timezone);

    if (!parsedDate.isValid()) {
      return res.status(400).json({ message: "Invalid date format" });
    }

    // Selected date
    const startOfDay = parsedDate.clone().startOf("day").toDate();
    const endOfDay = parsedDate.clone().endOf("day").toDate();

    // Previous date
    const prevDate = parsedDate.clone().subtract(1, "day");
    const prevStartOfDay = prevDate.clone().startOf("day").toDate();
    const prevEndOfDay = prevDate.clone().endOf("day").toDate();

    // 🔥 Single DB Query
    const orders = await Order.find({
      createdAt: {
        $gte: prevStartOfDay,
        $lte: endOfDay,
      },
    })
      .sort({ createdAt: -1 })
      .select(
        `createdAt orderStatus totalAmount customerSource createdFrom paidAmount userId ${ORDER_DISCOUNT_FIELDS} ${PRODUCT_FIELDS}`
      )
      .populate("userId", "totalCompletedOrderCount")
      .lean();

    // Split orders in memory
    const todayOrders: OrderType[] = [];
    const prevOrders: OrderType[] = [];

    orders.forEach((order: any) => {
      const createdAt = new Date(order.createdAt);

      if (createdAt >= startOfDay && createdAt <= endOfDay) {
        todayOrders.push(order);
      } else if (createdAt >= prevStartOfDay && createdAt <= prevEndOfDay) {
        prevOrders.push(order);
      }
    });

    // Today's metrics
    let totalOrderedProducts = 0;
    let estimatedProfit = 0;
    let totalPaymentReceived = 0;
    let newCustomers = 0;
    let repeatedCustomers = 0;
    let regularCustomers = 0;

    todayOrders.forEach((order: OrderType) => {
      const confirmedCount = order.userId?.totalCompletedOrderCount ?? 0;

      if (confirmedCount > 5) regularCustomers++;
      else if (confirmedCount > 1) repeatedCustomers++;
      else newCustomers++;

      totalPaymentReceived += Number(order.paidAmount ?? 0);

      if (order.orderStatus !== "Cancelled") {
        order.products.forEach((product: OrderedProductType) => {
          totalOrderedProducts += product.quantity;
          estimatedProfit +=
            lineProfit(order, product);
        });
      }
    });

    const metrics = calculateMetricsForDate(todayOrders);
    const categoriesAndBrandsQuantities =
      calculateCategoryAndBrandQuantities(todayOrders);

    // Previous metrics
    let prevTotalOrderedProducts = 0;
    let prevEstimatedProfit = 0;
    let prevTotalPaymentReceived = 0;

    prevOrders.forEach((order: OrderType) => {
      prevTotalPaymentReceived += Number(order.paidAmount ?? 0);

      if (order.orderStatus !== "Cancelled") {
        order.products.forEach((product: OrderedProductType) => {
          prevTotalOrderedProducts += product.quantity;
          prevEstimatedProfit +=
            lineProfit(order, product);
        });
      }
    });

    const prevMetrics = calculateMetricsForDate(prevOrders);

    const customerAnalytics = [
      { customerType: "New", count: newCustomers },
      { customerType: "Repeated", count: repeatedCustomers },
      { customerType: "Regular", count: regularCustomers },
    ];

    const hourlyToday = getHourlyBreakdownFromOrders(todayOrders);
    const hourlyYesterday = getHourlyBreakdownFromOrders(prevOrders);

    return res.status(200).json({
      message: "Daily sale summary retrieved successfully",
      result: {
        selectedDate: {
          date: parsedDate.format("DD-MM-YYYY"),
          summery: categoriesAndBrandsQuantities,
          metrics,
          totalOrderedProducts,
          estimatedProfit,
          totalPaymentReceived,
          customerAnalytics,
          hourlyBreakdown: hourlyToday,
        },
        previousDate: {
          date: prevDate.format("DD-MM-YYYY"),
          metrics: prevMetrics,
          totalOrderedProducts: prevTotalOrderedProducts,
          estimatedProfit: prevEstimatedProfit,
          totalPaymentReceived: prevTotalPaymentReceived,
          hourlyBreakdown: hourlyYesterday,
        },
      },
      success: true,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

export const getOrdersListForLastSevenDays: RequestHandler = async (
  req,
  res
) => {
  try {
    // Today plus the previous six days.
    const endDate = moment.tz(REPORT_TIMEZONE).endOf("day");
    const startDate = endDate.clone().subtract(6, "days").startOf("day");
    const rows = await getSalesRows(startDate.toDate(), endDate.toDate());

    // Send the report as a response
    return res.status(200).json({
      message: "Last week Order summery retrieved successfully",
      result: {
        report: dailyMetrics(rows, startDate, endDate).map(
          ({ day, metrics }) => ({
            date: day.format(REPORT_DAY_FORMAT),
            ...metrics,
          })
        ),
        summery: {
          ...metricsFromRows(rows),
          ...productTotalsFromRows(rows, ["Delivered"]),
        },
      },
      success: true,
    });
  } catch (err: any) {
    // Handle errors
    console.error(err);
    res.status(500).json({ message: "Internal server error" });
  }
};
export const getOrdersListForLastThirtyDays: RequestHandler = async (
  req,
  res
) => {
  try {
    const { month, year } = req.query;
    if (!month || !year) {
      return res.status(400).json({ message: "Month and year are required" });
    }

    const startDate = moment
      .tz(
        {
          year: parseInt(year as string),
          month: parseInt(month as string) - 1,
        },
        REPORT_TIMEZONE
      )
      .startOf("month");
    const endDate = startDate.clone().endOf("month");
    if (!startDate.isValid()) {
      return res.status(400).json({ message: "Invalid month or year" });
    }
    const rows = await getSalesRows(startDate.toDate(), endDate.toDate());

    // Send the report as a response
    return res.status(200).json({
      message: "Order summary for the selected month retrieved successfully",
      result: {
        report: dailyMetrics(rows, startDate, endDate).map(
          ({ day, metrics }) => ({
            date: day.format(REPORT_DAY_FORMAT),
            ...metrics,
          })
        ),
        summery: {
          ...metricsFromRows(rows),
          ...productTotalsFromRows(rows),
        },
      },
      success: true,
    });
  } catch (err: any) {
    // Handle errors
    console.error(err);
    res.status(500).json({ message: "Internal server error" });
  }
};

export const getOrdersListForYear: RequestHandler = async (req, res) => {
  try {
    const { year } = req.query;
    if (!year) {
      return res.status(400).json({ message: "Year is required" });
    }

    const yearNumber = parseInt(year as string);
    if (Number.isNaN(yearNumber)) {
      return res.status(400).json({ message: "Invalid year" });
    }

    // Send the report as a response
    return res.status(200).json({
      message: "Yearly order summary retrieved successfully",
      results: await getYearReport(yearNumber),
      success: true,
    });
  } catch (err: any) {
    // Handle errors
    console.error(err);
    res.status(500).json({ message: "Internal server error" });
  }
};

export const getOrdersListForDateRange: RequestHandler = async (req, res) => {
  try {
    const { start_date, end_date } = req.query;
    const timezone = "Etc/GMT-6"; // Adjust timezone as needed

    // Validate that both start_date and end_date are provided
    if (!start_date || !end_date) {
      return res
        .status(400)
        .json({ message: "Start date and end date are required" });
    }

    // Parse and validate the dates
    const startDate = moment.tz(start_date as string, timezone).startOf("day");
    const endDate = moment.tz(end_date as string, timezone).endOf("day");

    if (!startDate.isValid() || !endDate.isValid()) {
      return res
        .status(400)
        .json({ message: "Invalid start date or end date" });
    }

    // Ensure the end date is not before the start date
    if (endDate.isBefore(startDate)) {
      return res
        .status(400)
        .json({ message: "End date cannot be before start date" });
    }

    const rows = await getSalesRows(startDate.toDate(), endDate.toDate());

    // Send the report as a response
    return res.status(200).json({
      message:
        "Order summary for the selected date range retrieved successfully",
      result: {
        report: dailyMetrics(rows, startDate, endDate).map(
          ({ day, metrics }) => ({
            date: day.format(REPORT_DAY_FORMAT),
            ...metrics,
          })
        ),
        summary: {
          ...metricsFromRows(rows),
          ...productTotalsFromRows(rows),
        },
      },
      success: true,
    });
  } catch (err: any) {
    // Handle errors
    console.error(err);
    res.status(500).json({ message: "Internal server error" });
  }
};

export const getProductWiseSalesSummary: RequestHandler = async (req, res) => {
  try {
    const { start_date, end_date, status } = req.query;
    const timezone = "Etc/GMT-6"; // Adjust timezone as needed

    // Validate that both start_date and end_date are provided
    if (!start_date || !end_date) {
      return res
        .status(400)
        .json({ message: "Start date and end date are required" });
    }

    // Parse and validate the dates
    const startDate = moment.tz(start_date as string, timezone).startOf("day");
    const endDate = moment.tz(end_date as string, timezone).endOf("day");

    if (!startDate.isValid() || !endDate.isValid()) {
      return res
        .status(400)
        .json({ message: "Invalid start date or end date" });
    }

    // Ensure the end date is not before the start date
    if (endDate.isBefore(startDate)) {
      return res
        .status(400)
        .json({ message: "End date cannot be before start date" });
    }

    // Create the base query with date filtering
    let query: any = {
      createdAt: { $gte: startDate.toDate(), $lte: endDate.toDate() },
    };

    // If a status is provided, add it to the query
    if (status) {
      query.orderStatus = status;
    }

    const [results, totalOrders] = await Promise.all([
      getCategorySales(query),
      Order.countDocuments(query),
    ]);

    // Roll the already-grouped rows up once so the client does not have to.
    const summary = results.reduce(
      (acc, category) => ({
        totalOrders: acc.totalOrders,
        totalCategories: acc.totalCategories + 1,
        totalProducts: acc.totalProducts + category.products.length,
        totalQuantity: acc.totalQuantity + category.totalQuantity,
        totalRevenue: acc.totalRevenue + category.totalRevenue,
        totalDiscountedRevenue:
          acc.totalDiscountedRevenue + category.totalDiscountedRevenue,
        totalProfit: acc.totalProfit + category.totalProfit,
      }),
      {
        totalOrders,
        totalCategories: 0,
        totalProducts: 0,
        totalQuantity: 0,
        totalRevenue: 0,
        totalDiscountedRevenue: 0,
        totalProfit: 0,
      }
    );

    // Send the report as a response
    return res.status(200).json({
      message: "Order list for the selected date range retrieved successfully",
      results,
      summary,
      success: true,
    });
  } catch (err: any) {
    // Handle errors
    console.error(err);
    res.status(500).json({ message: "Internal server error" });
  }
};

export const getSingleProductWiseSalesSummary: RequestHandler = async (
  req,
  res
) => {
  try {
    const { start_date, end_date, status } = req.query;
    const { productId } = req.params; // Get productId from URL
    const timezone = "Etc/GMT-6"; // Adjust timezone as needed

    // Validate that productId is provided
    if (!productId) {
      return res.status(400).json({ message: "Product ID is required" });
    }

    // Validate that start_date and end_date are provided
    if (!start_date || !end_date) {
      return res
        .status(400)
        .json({ message: "Start date and end date are required" });
    }

    // Parse and validate the dates
    const startDate = moment.tz(start_date as string, timezone).startOf("day");
    const endDate = moment.tz(end_date as string, timezone).endOf("day");

    if (!startDate.isValid() || !endDate.isValid()) {
      return res
        .status(400)
        .json({ message: "Invalid start date or end date" });
    }

    // Ensure the end date is not before the start date
    if (endDate.isBefore(startDate)) {
      return res
        .status(400)
        .json({ message: "End date cannot be before start date" });
    }

    // Create the query with required productId
    let query: any = {
      "products.productId": productId, // Only orders containing this product
      createdAt: { $gte: startDate.toDate(), $lte: endDate.toDate() },
    };

    // If a status is provided, add it to the query
    if (status) {
      query.orderStatus = status;
    }

    // Query the database for orders matching criteria
    const orders: any = await Order.find(query)
      .select(
        `orderStatus totalAmount customerSource createdFrom ${ORDER_DISCOUNT_FIELDS} ${PRODUCT_FIELDS}`
      )
      .lean();

    const categoriesAndBrandsQuantities =
      calculateCategoryAndBrandQuantities(orders);

    // Send the report as a response
    return res.status(200).json({
      message:
        "Order list for the selected product and date range retrieved successfully",
      results: calculateProductMetrics(orders, productId),
      variants: calculateProductSizeBreakdown(orders, productId),
      metrics: categoriesAndBrandsQuantities,
      success: true,
    });
  } catch (err: any) {
    // Handle errors
    console.error(err);
    res.status(500).json({ message: "Internal server error" });
  }
};
