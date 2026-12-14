import { RequestHandler } from "express";
import Order from "../Models/OrderModel";
import { HttpStatusCode } from "axios";
import Product from "../Models/ProductsModel";
import IncompleteOrders from "../AdminModels/IncompleteOrderModel";
import Review from "../Models/ReviewsModel";

//
interface AnalyticsData {
  orderCount: number;
  totalAmount: number;
}

interface DailyAnalyticsData extends AnalyticsData {
  dateText: string;
}

interface AnalyticsResponse {
  message: string;
  data: {
    today: AnalyticsData;
    thisWeek: AnalyticsData;
    thisMonth: AnalyticsData;
    dailyThisWeek: DailyAnalyticsData[];
    dailyThisMonth: DailyAnalyticsData[];
  };
}

export const getOverallCountForDashboard: RequestHandler = async (req, res) => {
  try {
    const [
      totalProductCount,
      pendingOrderCount,
      incompleteOrderCount,
      pendingReviewsCount,
    ] = await Promise.all([
      Product.countDocuments(),
      Order.countDocuments({ orderStatus: "Pending" }),
      IncompleteOrders.countDocuments({ status: "Pending" }),
      Review.countDocuments({ status: "Pending" }),
    ]);

    return res.status(HttpStatusCode.Ok).json({
      success: true,
      message: "User Details retrieve By User id Successful",
      result: {
        totalProductCount,
        pendingOrderCount,
        incompleteOrderCount,
        pendingReviewsCount,
      },
    });
  } catch (error) {
    return res.status(HttpStatusCode.InternalServerError).json({
      success: false,
      message: "Internal server error",
      error,
    });
  }
};

export const getAnalyticsData: RequestHandler = async (req, res) => {
  try {
    // Get the current date
    const currentDate = new Date();

    // Calculate the start and end dates for today
    const todayStart = new Date(currentDate);
    todayStart.setHours(0, 0, 0, 0);

    const todayEnd = new Date(currentDate);
    todayEnd.setHours(23, 59, 59, 999);

    // Calculate the start and end dates for this week
    const currentDay = currentDate.getDay();
    const weekStart = new Date(currentDate);
    weekStart.setDate(currentDate.getDate() - currentDay);
    weekStart.setHours(0, 0, 0, 0);

    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 6);
    weekEnd.setHours(23, 59, 59, 999);

    // Calculate the start and end dates for this month
    const currentMonth = currentDate.getMonth();
    const monthStart = new Date(currentDate);
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);

    const nextMonthStart = new Date(currentDate);
    nextMonthStart.setMonth(currentMonth + 1, 1);
    nextMonthStart.setHours(0, 0, 0, 0);
    nextMonthStart.setMilliseconds(nextMonthStart.getMilliseconds() - 1);

    // Find orders that belong to today, this week, and this month
    const ordersToday = await Order.find({
      createdAt: {
        $gte: todayStart,
        $lte: todayEnd,
      },
    });
    /*  const ordersToday = await Order.find({
      created_at: {
        $gte: todayStart.toISOString(),
        $lte: todayEnd.toISOString(),
      },
    });
 */
    const ordersThisWeek = await Order.find({
      createdAt: {
        $gte: weekStart.toISOString(),
        $lte: weekEnd.toISOString(),
      },
    });

    const ordersThisMonth = await Order.find({
      createdAt: {
        $gte: monthStart.toISOString(),
        $lte: nextMonthStart.toISOString(),
      },
    });

    const todayData: AnalyticsData = {
      orderCount: ordersToday.length,
      totalAmount: ordersToday.reduce(
        (total: any, order: any) => total + order.totalAmount,
        0
      ),
    };

    const thisWeekData: AnalyticsData = {
      orderCount: ordersThisWeek.length,
      totalAmount: ordersThisWeek.reduce(
        (total: any, order: any) => total + order.totalAmount,
        0
      ),
    };

    const thisMonthData: AnalyticsData = {
      orderCount: ordersThisMonth.length,
      totalAmount: ordersThisMonth.reduce(
        (total: any, order: any) => total + order.totalAmount,
        0
      ),
    };
    console.log(
      "order this week",
      ordersThisWeek,
      weekStart,
      new Date("Wed Sep 20 2023 21:37:43 GMT+0600 (Bangladesh Standard Time)")
    );

    // Calculate data for every day of this week
    const dailyThisWeek: DailyAnalyticsData[] = [];
    for (let i = 0; i < 7; i++) {
      const startOfDay = new Date(weekStart);
      startOfDay.setDate(weekStart.getDate() + i);
      startOfDay.setHours(0, 0, 0, 0);

      const endOfDay = new Date(startOfDay);
      endOfDay.setHours(23, 59, 59, 999);

      const ordersForDay = await Order.find({
        createdAt: {
          $gte: startOfDay.toISOString(),
          $lte: endOfDay.toISOString(),
        },
      });

      const dailyData: DailyAnalyticsData = {
        orderCount: ordersForDay.length,
        totalAmount: ordersForDay.reduce(
          (total: any, order: any) => total + order.totalAmount,
          0
        ),
        dateText: startOfDay.toDateString(),
      };

      dailyThisWeek.push(dailyData);
    }

    // Calculate data for every day of this month
    const dailyThisMonth: DailyAnalyticsData[] = [];
    for (let i = 0; i < currentDate.getDate(); i++) {
      const startOfDay = new Date(monthStart);
      startOfDay.setDate(monthStart.getDate() + i);
      startOfDay.setHours(0, 0, 0, 0);

      const endOfDay = new Date(startOfDay);
      endOfDay.setHours(23, 59, 59, 999);

      const ordersForDay = await Order.find({
        createdAt: {
          $gte: startOfDay.toISOString(),
          $lte: endOfDay.toISOString(),
        },
      });

      const dailyData: DailyAnalyticsData = {
        orderCount: ordersForDay.length,
        totalAmount: ordersForDay.reduce(
          (total: any, order: any) => total + order.totalAmount,
          0
        ),
        dateText: startOfDay.toDateString(),
      };

      dailyThisMonth.push(dailyData);
    }

    const response: AnalyticsResponse = {
      message: "Analytics data retrieved successfully",
      data: {
        today: todayData,
        thisWeek: thisWeekData,
        thisMonth: thisMonthData,
        dailyThisWeek,
        dailyThisMonth,
      },
    };

    return res.status(200).json(response);
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};
