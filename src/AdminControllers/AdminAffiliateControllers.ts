// order controllers

import { RequestHandler } from "express";
import CouponOrder from "../Models/CouponOrderModel";
import AffiliatePayment from "../AdminModels/AffiliatePaymentModel";
import AffiliateUsers from "../AdminModels/AffiliateUserModel";
import Users from "../Models/UserModels";
import {
  MIN_AFFILIATE_WITHDRAWAL,
  addAffiliateStats,
  canManageAffiliates,
  getAffiliateStats,
  isWithdrawable,
  sumNetCommission,
} from "../Utils/AffiliateUtils";
import mongoose from "mongoose";

const AFFILIATE_USER_FIELDS = "name mobileNumber email role";

/** A problem the user can act on; sent with its own status and message. */
class AffiliateError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Every affiliate: collaborators, plus anyone who once was one. */
const getAffiliates = async () => {
  const [records, collaborators] = await Promise.all([
    AffiliateUsers.find()
      .sort({ createdAt: -1 })
      .populate({ path: "affiliateUser", select: AFFILIATE_USER_FIELDS })
      .lean(),
    Users.find({ role: "collaborator" })
      .select(`${AFFILIATE_USER_FIELDS} createdAt updatedAt`)
      .lean(),
  ]);

  const affiliates = new Map<string, any>();
  records.forEach((record: any) => {
    // The account behind an old record may have been deleted.
    const id = record.affiliateUser?._id;
    if (id && !affiliates.has(String(id))) affiliates.set(String(id), record);
  });
  collaborators.forEach((user: any) => {
    if (affiliates.has(String(user._id))) return;
    const { createdAt, updatedAt, ...affiliateUser } = user;
    affiliates.set(String(user._id), {
      _id: user._id,
      affiliateUser,
      createdAt,
      updatedAt,
    });
  });
  return affiliates;
};

export const getAllCouponOrders: RequestHandler = async (req, res) => {
  const { tokenPayload, user } = req.body;
  const { couponType } = req.query;
  const query: any = {};
  // Collaborators only ever get the orders of their own coupons.
  if (couponType === "only-me" || user?.role === "collaborator") {
    query.couponCreatorDetails = tokenPayload?._id;
  }
  try {
    const totalCount = await CouponOrder.countDocuments(query);
    const coupons = await CouponOrder.find(query)
      .sort({ createdAt: -1 })
      .populate({
        path: "orderDetails",
      })
      .populate({
        path: "couponDetails",
      })
      .populate({
        path: "couponCreatorDetails",
        select: "name mobileNumber email role",
      });

    res.status(201).json({
      message: "Coupons retrieved successfully",
      results: coupons,
      type: couponType,
      status: true,
      totalCount,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to get Coupons", error: error.message });
  }
};
export const getAllAffiliateUser: RequestHandler = async (req, res) => {
  try {
    const affiliates = await getAffiliates();
    const stats = await getAffiliateStats([...affiliates.keys()]);
    const results = [...affiliates].map(([id, record]) => ({
      ...record,
      ...stats.get(id),
    }));

    res.status(200).json({
      message: "Affiliate Users retrieved successfully",
      results,
      status: true,
      totalCount: results.length,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to get affiliates", error: error.message });
  }
};

/** Own figures; for super admins and admins, `couponType=all` adds up everyone. */
export const getAffiliateDashboardAnalytics: RequestHandler = async (
  req,
  res
) => {
  const { user } = req.body;
  const ownId = String(user._id);
  const showAll = req.query.couponType === "all" && canManageAffiliates(user);

  try {
    const affiliateIds = showAll ? [...(await getAffiliates()).keys()] : [];
    const stats = await getAffiliateStats([
      ...new Set([...affiliateIds, ownId]),
    ]);
    const own = stats.get(ownId)!;

    return res.status(200).json({
      message: "Affiliate earning data retrieved successfully",
      result: showAll
        ? addAffiliateStats(affiliateIds.map((id) => stats.get(id)!))
        : own,
      ownWithdrawAbleAmount: own.withdrawAbleAmount,
      minimumWithdrawal: MIN_AFFILIATE_WITHDRAWAL,
      type: showAll ? "all" : "only-me",
      status: true,
    });
  } catch (error: any) {
    return res.status(500).json({
      message: "Server error while retrieving affiliate earning data",
      error: error.message,
      status: false,
    });
  }
};

export const getAffiliateUserDetails: RequestHandler = async (req, res) => {
  const { id } = req.params;

  try {
    const affiliateUser = mongoose.isValidObjectId(id)
      ? await Users.findById(id).select(AFFILIATE_USER_FIELDS).lean()
      : null;

    if (!affiliateUser) {
      return res
        .status(404)
        .json({ message: "Affiliate not found", status: false });
    }

    const stats = await getAffiliateStats([id]);
    return res.status(200).json({
      message: "Affiliate earning data retrieved successfully",
      result: { ...stats.get(id), affiliateUser },
      status: true,
    });
  } catch (error: any) {
    return res.status(500).json({
      message: "Server error while retrieving affiliate earning data",
      error: error.message,
      status: false,
    });
  }
};

// POST /api/affiliate-payments/request
export const createAffiliatePaymentRequest: RequestHandler = async (
  req,
  res
) => {
  const userId = req.body.tokenPayload._id;

  try {
    let paymentRequestId: any;

    // One transaction, so two clicks can never request the same order twice.
    await mongoose.connection.transaction(async (session) => {
      const unpaidOrders = await CouponOrder.find({
        couponCreatorDetails: userId,
        paymentStatus: "un-paid",
      })
        .populate({ path: "orderDetails", select: "orderStatus" })
        .session(session);

      const orders = unpaidOrders.filter(isWithdrawable);
      const amount = sumNetCommission(orders);

      if (amount < MIN_AFFILIATE_WITHDRAWAL) {
        throw new AffiliateError(
          400,
          `Payments can be requested from ৳${MIN_AFFILIATE_WITHDRAWAL.toLocaleString(
            "en-US"
          )}. You can withdraw ৳${amount.toLocaleString("en-US")} now.`
        );
      }

      const orderIds = orders.map((order: any) => order._id);
      const [payment] = await AffiliatePayment.create(
        [
          {
            affiliateUser: userId,
            couponOrders: orderIds,
            amount,
            status: "PENDING",
          },
        ],
        { session }
      );
      await CouponOrder.updateMany(
        { _id: { $in: orderIds } },
        { $set: { paymentStatus: "requested" } },
        { session }
      );
      paymentRequestId = payment._id;
    });

    return res.status(201).json({
      message: "Payment request sent",
      paymentRequestId,
      status: true,
    });
  } catch (error) {
    if (error instanceof AffiliateError) {
      return res.status(error.status).json({ message: error.message });
    }
    console.error("Error creating affiliate payment request:", error);
    return res
      .status(500)
      .json({ message: "Server error while processing request." });
  }
};

export const getAffiliatePaymentRequests: RequestHandler = async (req, res) => {
  const { tokenPayload, user } = req.body;
  const { couponType } = req.query;

  try {
    const query: any = {};
    if (couponType === "only-me" || !canManageAffiliates(user)) {
      query.affiliateUser = tokenPayload?._id;
    }

    const paymentRequests = await AffiliatePayment.find(query)
      .sort({ createdAt: -1 })
      .populate({
        path: "couponOrders",
        populate: {
          path: "orderDetails",
          select: "orderStatus totalAmount createdAt",
        },
      })
      .populate("affiliateUser", "name email")
      .populate("resolvedBy", "name email mobileNumber role");

    return res.status(200).json({
      message: "Affiliate payment requests fetched successfully.",
      count: paymentRequests.length,
      results: paymentRequests,
    });
  } catch (error) {
    console.error("Error fetching affiliate payment requests:", error);
    return res.status(500).json({
      message: "Server error while fetching payment requests.",
    });
  }
};

//get single payment request details
export const getAffiliateSinglePaymentRequestDetails: RequestHandler = async (
  req,
  res
) => {
  const { id } = req.params;
  const { tokenPayload, user } = req.body;

  try {
    if (!mongoose.isValidObjectId(id)) {
      return res.status(404).json({ message: "Payment request not found." });
    }
    const query: any = { _id: id };
    if (!canManageAffiliates(user)) query.affiliateUser = tokenPayload._id;

    const paymentRequest = await AffiliatePayment.findOne(query)
      .populate({
        path: "couponOrders",
        populate: [
          {
            path: "orderDetails",
            select: "orderId name phoneNumber totalAmount orderStatus",
          },
        ],
      })
      .populate({
        path: "affiliateUser",
        select: "name mobileNumber email role",
      })
      .populate("resolvedBy", "name email mobileNumber role");

    if (!paymentRequest) {
      return res.status(404).json({ message: "Payment request not found." });
    }

    return res.status(200).json({
      message: "Payment request retrieved successfully",
      result: paymentRequest,
      status: true,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};

// PATCH /api/affiliate-payments/:id/status
export const updateAffiliatePaymentRequestStatus: RequestHandler = async (
  req,
  res
) => {
  const { id } = req.params;
  const { status, tokenPayload } = req.body;

  if (!["APPROVED", "REJECTED"].includes(status)) {
    return res.status(400).json({ message: "Invalid status value." });
  }

  try {
    if (!mongoose.isValidObjectId(id)) {
      throw new AffiliateError(404, "Payment request not found.");
    }

    await mongoose.connection.transaction(async (session) => {
      // Matching on PENDING settles a request once, even on two clicks.
      const paymentRequest = await AffiliatePayment.findOneAndUpdate(
        { _id: id, status: "PENDING" },
        { $set: { status, resolvedBy: tokenPayload._id } },
        { new: true, session }
      );

      if (!paymentRequest) {
        const settled = await AffiliatePayment.findById(id).session(session);
        throw settled
          ? new AffiliateError(
              400,
              `Payment request is already ${settled.status.toLowerCase()}.`
            )
          : new AffiliateError(404, "Payment request not found.");
      }

      // A rejected request puts its orders back into the withdrawable amount.
      await CouponOrder.updateMany(
        { _id: { $in: paymentRequest.couponOrders } },
        { $set: { paymentStatus: status === "APPROVED" ? "paid" : "un-paid" } },
        { session }
      );
    });

    return res.status(200).json({
      message: `Payment request ${status.toLowerCase()} successfully.`,
      status,
    });
  } catch (error) {
    if (error instanceof AffiliateError) {
      return res.status(error.status).json({ message: error.message });
    }
    console.error("Error updating payment request status:", error);
    return res
      .status(500)
      .json({ message: "Server error while updating payment request status." });
  }
};
