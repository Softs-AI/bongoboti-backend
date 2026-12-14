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
  calculateProductMetricsGroupByCategory,
  calculateProductSizeBreakdown,
} from "../Utils/OrdersSummerGenerateFunction";

interface DailyReport {
  date: string;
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

export const getOrdersSummery: RequestHandler = async (req, res) => {
  try {
    /* const getTotalAmount = async (query = {}) => {
      const result = await Order.aggregate([
        { $match: query },
        { $group: { _id: null, totalAmount: { $sum: "$totalAmount" } } },
      ]);

      return result.length > 0 ? result[0].totalAmount : 0;
    }; */

    const orders = await Order.find();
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
        "_id createdAt orderStatus products totalAmount customerSource createdFrom paidAmount userId orderId"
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
          orders: todayOrders,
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
    // Calculate the date range for the last 7 days
    // const sevenDaysAgo: Date = new Date();
    // sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
    // Set the timezone to GMT +6
    const timezone = "Etc/GMT-6"; // Note: GMT-6 is used here because moment-timezone uses the opposite sign for offset

    // Calculate the date range for the last 7 days
    // Calculate the start of the day for seven days ago
    // 6, not 7: the report loop below covers today plus the previous six days.
    // Fetching 7 days back pulled in an extra day that inflated `summery`
    // relative to the daily rows it is displayed beside.
    const sevenDaysAgo = moment
      .tz(timezone)
      .subtract(6, "days")
      .startOf("day")
      .toDate();

    const currentDate = moment.tz(timezone).startOf("day").toDate();

    // Query the database for orders within the last 7 days
    const orders: any = await Order.find({ createdAt: { $gte: sevenDaysAgo } });

    // Initialize variables to store the report data
    let report: DailyReport[] = [];
    // const currentDate: any = new Date();

    // Iterate over each of the last 7 days
    for (let i: any = 0; i < 7; i++) {
      const date = moment.tz(timezone).subtract(i, "days").startOf("day");
      const dateEnd = moment(date).endOf("day");

      // Filter orders for the current date
      const ordersForDate: any = orders.filter((order: any) =>
        moment(order.createdAt).isBetween(date, dateEnd, null, "[]")
      );

      // Calculate metrics for orders on the current date
      const metrics = calculateMetricsForDate(ordersForDate);

      // Create an object with the metrics for the current date
      const dailyReport: DailyReport = {
        date: date.format("dddd D MMMM YYYY"),
        ...metrics,
      };

      // Add the daily report to the array
      report.unshift(dailyReport); // Add to the beginning to maintain order from most recent to oldest
    }

    const summery = calculateMetricsForDate(orders);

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

    // Send the report as a response
    return res.status(200).json({
      message: "Last week Order summery retrieved successfully",
      result: {
        report: report,
        // orders: orders,
        summery: {
          ...summery,
          totalDeliveredProducts,
          totalOrderedProducts,
          totalProfitOnDeliveredProducts,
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
    const timezone = "Etc/GMT-6"; // Note: GMT-6 is used here because moment-timezone uses the opposite sign for offset

    if (!month || !year) {
      return res.status(400).json({ message: "Month and year are required" });
    }

    const startOfMonth = moment
      .tz(
        {
          year: parseInt(year as string),
          month: parseInt(month as string) - 1,
        },
        timezone
      )
      .startOf("month")
      .toDate();
    const endOfMonth = moment
      .tz(
        {
          year: parseInt(year as string),
          month: parseInt(month as string) - 1,
        },
        timezone
      )
      .endOf("month")
      .toDate();

    // Query the database for orders within the specified month
    const orders: any = await Order.find({
      createdAt: { $gte: startOfMonth, $lte: endOfMonth },
    }).select("_id createdAt orderStatus products totalAmount");

    // Initialize variables to store the report data
    let report: DailyReport[] = [];

    // Iterate over each day of the specified month
    const daysInMonth = moment
      .tz(
        {
          year: parseInt(year as string),
          month: parseInt(month as string) - 1,
        },
        timezone
      )
      .daysInMonth();
    for (let i: any = 0; i < daysInMonth; i++) {
      const date = moment
        .tz(
          {
            year: parseInt(year as string),
            month: parseInt(month as string) - 1,
            day: i + 1,
          },
          timezone
        )
        .startOf("day");
      const dateEnd = moment(date).endOf("day");

      // Filter orders for the current date
      const ordersForDate: any = orders.filter((order: any) =>
        moment(order.createdAt).isBetween(date, dateEnd, null, "[]")
      );

      // Calculate metrics for orders on the current date
      const metrics = calculateMetricsForDate(ordersForDate);

      // Create an object with the metrics for the current date
      const dailyReport: DailyReport = {
        date: date.format("dddd D MMMM YYYY"),
        ...metrics,
      };

      // Add the daily report to the array
      report.push(dailyReport); // Add to the end to maintain order from oldest to most recent
    }

    const summery = calculateMetricsForDate(orders);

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
          const profit =
            lineProfit(order, product);
          totalProfitOnDeliveredProducts += profit;
        }
      });
    });

    // Send the report as a response
    return res.status(200).json({
      message: "Order summary for the selected month retrieved successfully",
      result: {
        report: report,
        // orders: orders,
        summery: {
          ...summery,
          totalDeliveredProducts,
          totalOrderedProducts,
          totalProfitOnDeliveredProducts,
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
    const timezone = "Etc/GMT+6"; // Adjust timezone to correct GMT offset

    if (!year) {
      return res.status(400).json({ message: "Year is required" });
    }

    let yearlyReport: any[] = [];

    for (let month = 0; month < 12; month++) {
      const startOfMonth = moment
        .tz({ year: parseInt(year as string), month: month }, timezone)
        .startOf("month")
        .toDate();
      const endOfMonth = moment
        .tz({ year: parseInt(year as string), month: month }, timezone)
        .endOf("month")
        .toDate();

      // Query the database for orders within the specified month
      const orders: any = await Order.find({
        createdAt: { $gte: startOfMonth, $lte: endOfMonth },
      }).select("_id createdAt orderStatus products totalAmount");

      const metrics = calculateMetricsForDate(orders);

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
            const profit =
              lineProfit(order, product);
            totalProfitOnDeliveredProducts += profit;
          }
        });
      });

      // Create an object with the metrics for the current month
      const monthlyReport: any = {
        month: moment(startOfMonth).format("MMMM YYYY"),
        ...metrics,
        totalOrderedProducts,
        totalDeliveredProducts,
        totalProfitOnDeliveredProducts,
      };

      // Add the monthly report to the array
      yearlyReport.push(monthlyReport);
    }

    // Send the report as a response
    return res.status(200).json({
      message: "Yearly order summary retrieved successfully",
      results: yearlyReport,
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

    // Query the database for orders within the specified date range
    //update select to optimize data size
    const orders: any = await Order.find({
      createdAt: { $gte: startDate.toDate(), $lte: endDate.toDate() },
    }).select("_id createdAt orderStatus products totalAmount");

    // Initialize variables to store the report data
    let report: DailyReport[] = [];

    // Get the number of days between start_date and end_date
    const daysBetween = endDate.diff(startDate, "days");

    // Iterate over each day within the date range
    for (let i = 0; i <= daysBetween; i++) {
      const currentDate = moment(startDate).add(i, "days").startOf("day");
      const dateEnd = moment(currentDate).endOf("day");

      // Filter orders for the current date
      const ordersForDate: any = orders.filter((order: any) =>
        moment(order.createdAt).isBetween(currentDate, dateEnd, null, "[]")
      );

      // Calculate metrics for orders on the current date
      const metrics = calculateMetricsForDate(ordersForDate);

      // Create an object with the metrics for the current date
      const dailyReport: DailyReport = {
        date: currentDate.format("dddd D MMMM YYYY"),
        ...metrics,
      };

      // Add the daily report to the array
      report.push(dailyReport); // Add to the end to maintain chronological order
    }

    // Calculate summary metrics for the entire range
    const summary = calculateMetricsForDate(orders);

    // Initialize variables for product count and profit calculations
    let totalOrderedProducts = 0;
    let totalDeliveredProducts = 0;
    let totalProfitOnDeliveredProducts = 0;

    // Iterate over all orders to calculate total ordered products and profit
    orders.forEach((order: OrderType) => {
      order.products.forEach((product: OrderedProductType) => {
        totalOrderedProducts += product.quantity;
        if (
          order.orderStatus === "Delivered" ||
          order.orderStatus === "Confirmed"
        ) {
          totalDeliveredProducts += product.quantity;
          const profit =
            lineProfit(order, product);
          totalProfitOnDeliveredProducts += profit;
        }
      });
    });

    // Send the report as a response
    return res.status(200).json({
      message:
        "Order summary for the selected date range retrieved successfully",
      result: {
        report,
        summary: {
          ...summary,
          totalOrderedProducts,
          totalDeliveredProducts,
          totalProfitOnDeliveredProducts,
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

    // Query the database for orders within the specified date range and status
    const orders: any = await Order.find(query).select("products");

    const results = calculateProductMetricsGroupByCategory(orders);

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
        totalOrders: orders.length,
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
    const orders: any = await Order.find(query).select(
      "products orderStatus customerSource createdFrom"
    );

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
