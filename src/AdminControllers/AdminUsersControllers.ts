import { RequestHandler } from "express";
import Users from "../Models/UserModels";
import Order, { OrderType, OrderedProductType } from "../Models/OrderModel";
import { calculateCategoryAndBrandQuantities } from "../Utils/OrdersSummerGenerateFunction";
import { AddNewHistory } from "../Utils/HistoryUtils";
import {
  ensureReferralCode,
  getMinRedeemPoints,
} from "../Utils/ReferralWallet";

const USER_LIST_SORTS: Record<string, any> = {
  newest: { createdAt: -1 },
  oldest: { createdAt: 1 },
  topSpenders: { totalCompletedOrderAmount: -1, createdAt: -1 },
  mostOrders: { totalOrderCount: -1, createdAt: -1 },
  mostPoints: { walletPoints: -1, createdAt: -1 },
  mostCancelled: { totalCanceledOrderCount: -1, createdAt: -1 },
};

/** Narrows the customer list to one group of customers. */
const USER_LIST_SEGMENTS: Record<string, any> = {
  ordered: { totalOrderCount: { $gt: 0 } },
  noOrders: { $or: [{ totalOrderCount: 0 }, { totalOrderCount: null }] },
  delivered: { totalCompletedOrderCount: { $gt: 0 } },
  repeat: { totalCompletedOrderCount: { $gt: 1 } },
  hasPoints: { walletPoints: { $gt: 0 } },
  referred: { referredBy: { $ne: null } },
  suspended: { $or: [{ isSuspended: true }, { isIpSuspended: true }] },
};

export const adminGetUsersList: RequestHandler = async (req, res) => {
  const {
    phoneNumber,
    name,
    referralCode,
    segment,
    sort,
    size = 20, // Default size to 10 if not specified
    page = 1,
  } = req.query;
  const query: any = {};
  const skip = (Number(page) - 1) * Number(size);

  if (phoneNumber && typeof phoneNumber === "string") {
    query.mobileNumber = { $regex: phoneNumber, $options: "i" };
  }
  if (name && typeof name === "string") {
    query.name = { $regex: name, $options: "i" };
  }
  if (referralCode && typeof referralCode === "string") {
    query.referralCode = referralCode.trim().toUpperCase();
  }
  query.role = "user";
  const segmentFilter =
    segment === "canRedeem"
      ? { walletPoints: { $gte: await getMinRedeemPoints() } }
      : typeof segment === "string"
        ? USER_LIST_SEGMENTS[segment]
        : undefined;
  const listQuery = segmentFilter ? { $and: [query, segmentFilter] } : query;
  const sortBy =
    (typeof sort === "string" && USER_LIST_SORTS[sort]) ||
    USER_LIST_SORTS.newest;

  try {
    const totalCount = await Users.countDocuments(listQuery);
    const usersList = await Users.find(listQuery)
      .select("-password -otp")
      .populate("referredBy", "name mobileNumber referralCode")
      .sort(sortBy)
      .skip(skip)
      .limit(Number(size));

    // Older accounts get their referral code the first time they are listed.
    await Promise.all(
      usersList
        .filter((user: any) => !user.referralCode)
        .map(async (user: any) => {
          try {
            user.referralCode = await ensureReferralCode(user._id);
          } catch {
            /* shown as "—" until next time */
          }
        }),
    );

    res.status(200).json({
      status: true,
      message: "Users list retrieved successfully",
      results: usersList,
      totalCount,
      totalPage: Math.ceil(totalCount / Number(size)) || 1,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to get users list", error: error.message });
  }
};

/** Headline numbers for the customers page (all customers, unfiltered). */
export const adminGetUsersStats: RequestHandler = async (_req, res) => {
  try {
    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    startOfMonth.setHours(0, 0, 0, 0);
    const minRedeemPoints = await getMinRedeemPoints();

    const [stats] = await Users.aggregate([
      { $match: { role: "user" } },
      {
        $group: {
          _id: null,
          totalCustomers: { $sum: 1 },
          newThisMonth: {
            $sum: { $cond: [{ $gte: ["$createdAt", startOfMonth] }, 1, 0] },
          },
          orderingCustomers: {
            $sum: { $cond: [{ $gt: ["$totalOrderCount", 0] }, 1, 0] },
          },
          repeatCustomers: {
            $sum: { $cond: [{ $gt: ["$totalCompletedOrderCount", 1] }, 1, 0] },
          },
          referredCustomers: {
            $sum: { $cond: [{ $ifNull: ["$referredBy", false] }, 1, 0] },
          },
          pointsOutstanding: { $sum: { $ifNull: ["$walletPoints", 0] } },
          customersCanRedeem: {
            $sum: {
              $cond: [
                { $gte: [{ $ifNull: ["$walletPoints", 0] }, minRedeemPoints] },
                1,
                0,
              ],
            },
          },
          suspendedCustomers: {
            $sum: {
              $cond: [
                { $or: [{ $eq: ["$isSuspended", true] }, { $eq: ["$isIpSuspended", true] }] },
                1,
                0,
              ],
            },
          },
          deliveredRevenue: {
            $sum: { $ifNull: ["$totalCompletedOrderAmount", 0] },
          },
        },
      },
    ]);

    res.status(200).json({
      status: true,
      message: "Customer stats retrieved successfully",
      result: {
        totalCustomers: 0,
        newThisMonth: 0,
        orderingCustomers: 0,
        repeatCustomers: 0,
        referredCustomers: 0,
        pointsOutstanding: 0,
        customersCanRedeem: 0,
        suspendedCustomers: 0,
        deliveredRevenue: 0,
        ...(stats ?? {}),
        _id: undefined,
        minRedeemPoints,
      },
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to get customer stats", error: error.message });
  }
};

export const adminGetSingleUserDetails: RequestHandler = async (req, res) => {
  const { userId } = req.params;
  try {
    const userDetails = await Users.findOne({
      _id: userId,
    }).select("-password -otp -otpExpiresAt");

    res.status(200).json({
      status: true,
      message: "Users details retrieved successfully",
      result: userDetails,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to get users list", error: error.message });
  }
};

export const adminGetSingleUserDetailsByMobileNumber: RequestHandler = async (
  req,
  res
) => {
  const { mobileNumber } = req.params;
  try {
    const userDetails = await Users.findOne({
      mobileNumber: mobileNumber,
    }).select("-password -otp -otpExpiresAt");

    res.status(200).json({
      status: true,
      message: "Users details retrieved successfully",
      result: userDetails,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to get users list", error: error.message });
  }
};

export const adminGetSingleUserOrderDetails: RequestHandler = async (
  req,
  res
) => {
  const { userId } = req.params;
  try {
    const orders: OrderType[] = await Order.find({
      userId,
    });

    const filteredData = orders.map((order: OrderType) => {
      return {
        orderId: order.orderId,
        name: order.name,
        phone: order.phoneNumber,
        division: order.division,
        district: order.district,
        totalAmount: order.totalAmount,
        paidAmount: order.paidAmount,
        dueAmount: order.dueAmount,
        bkashNumber: order.bkashNumber,
        couponDiscount: order.couponDiscount,
        offerDiscount: order.offerDiscount ?? 0,
        orderStatus: order.orderStatus,
        deliveryAddress: order.deliveryAddress,
        deliveryCharge: order.deliveryCharge,
        createdAt: order.createdAt,
      };
    });

    const categoriesAndBrandsQuantities =
      calculateCategoryAndBrandQuantities(orders);

    res.status(200).json({
      status: true,
      message: "User Orders list retrieved successfully",
      result: { orders: filteredData, summery: categoriesAndBrandsQuantities },
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to get users list", error: error.message });
  }
};

export const adminSuspendUser: RequestHandler = async (req, res) => {
  const { userId } = req.params;
  const { tokenPayload } = req.body;
  try {
    const updatedUser = await Users.findOneAndUpdate(
      { _id: userId },
      {
        $set: {
          isSuspended: req?.body?.isSuspended,
        },
      },
      { new: true }
    );

    await AddNewHistory({
      userId: tokenPayload?._id,
      title: req?.body?.isSuspended === true ? "Blocked" : "Unblocked",
      descriptions: `${
        req?.body?.isSuspended === true ? "Blocked" : "Unblocked"
      } User With phone: <strong>${
        updatedUser?.mobileNumber
      }</strong> and name: <strong>${updatedUser?.name}</strong>`,
    });

    res.status(200).json({
      status: true,
      message: "User suspended successfully",
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed suspended user", error: error.message });
  }
};
export const adminSuspendUserIpAddress: RequestHandler = async (req, res) => {
  const { userId } = req.params;
  const { tokenPayload } = req.body;
  const user = await Users.findById({ _id: userId });

  if (!user) {
    return res.status(404).json({
      status: false,
      message: "User not found",
    });
  }

  try {
    const updatedUser = await Users.findOneAndUpdate(
      { _id: userId },
      {
        $set: {
          isIpSuspended: req?.body?.isSuspended,
          suspendedIpAddress: req?.body?.isSuspended
            ? user?.userIpAddress
            : null,
        },
      },
      { new: true }
    );

    await AddNewHistory({
      userId: tokenPayload?._id,
      title: req?.body?.isSuspended === true ? "IP Blocked" : "IP Unblocked",
      descriptions: `${
        req?.body?.isSuspended === true ? "IP Blocked" : "IP Unblocked"
      } User With phone: <strong>${
        updatedUser?.mobileNumber
      }</strong> and name: <strong>${updatedUser?.name}</strong>`,
    });

    res.status(200).json({
      status: true,
      message: "User suspended successfully",
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed suspended user", error: error.message });
  }
};
