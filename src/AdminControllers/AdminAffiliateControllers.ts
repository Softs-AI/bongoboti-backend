// order controllers

import { RequestHandler } from "express";
import CouponOrder from "../Models/CouponOrderModel";
import AffiliatePayment from "../AdminModels/AffiliatePaymentModel";
import AffiliateUsers from "../AdminModels/AffiliateUserModel";

export const getAllCouponOrders: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;
  const { couponType } = req.query;
  const query: any = {};
  // Optionally, if you want to filter orders by coupons created by the logged-in user
  if (tokenPayload?._id && couponType && couponType === "only-me") {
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
  const query: any = {};
  try {
    const totalCount = await AffiliateUsers.countDocuments();
    const users = await AffiliateUsers.find(query)
      .sort({ createdAt: -1 })
      .populate({
        path: "affiliateUser",
        select: "name mobileNumber email role",
      });

    res.status(201).json({
      message: "Affiliate Users retrieved successfully",
      results: users,
      status: true,
      totalCount,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to get Coupons", error: error.message });
  }
};

export const getAffiliateDashboardAnalytics: RequestHandler = async (
  req,
  res
) => {
  const { id } = req.params;
  const { tokenPayload } = req.body;

  try {
    const affiliateEarning = await AffiliateUsers.findOne({
      affiliateUser: id ? id : tokenPayload._id,
    }).populate({
      path: "affiliateUser",
      select: "name mobileNumber email role",
    });

    if (!affiliateEarning) {
      return res.status(404).json({
        message: "Affiliate earning record not found",
        status: false,
      });
    }

    return res.status(200).json({
      message: "Affiliate earning data retrieved successfully",
      result: affiliateEarning,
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
  const { tokenPayload } = req.body;
  try {
    const userId = tokenPayload._id; // Assuming you're using middleware to attach the logged-in user

    // Step 1: Find eligible coupon orders
    const eligibleOrders = await CouponOrder.find({
      couponCreatorDetails: userId,
      paymentStatus: "un-paid",
    }).populate("orderDetails");

    // Filter to only include orders with Delivered status
    const deliveredOrders = eligibleOrders.filter((order: any) => {
      return order.orderDetails?.orderStatus === "Delivered";
    });

    if (deliveredOrders.length === 0) {
      return res
        .status(400)
        .json({ message: "No eligible orders found for payment request." });
    }

    const orderIds = deliveredOrders.map((order: any) => order._id);
    const totalAmount = deliveredOrders.reduce((sum: any, order: any) => {
      return (
        sum + (order.generatedProfitOnAffiliate || 0) - (order.discount || 0)
      );
    }, 0);

    // Step 2: Create payment request
    const newPayment = new AffiliatePayment({
      affiliateUser: userId,
      couponOrders: orderIds,
      amount: totalAmount,
      status: "PENDING",
      notes: [], // Optional: fill if needed
    });

    await newPayment.save();

    // Step 3: Optionally mark orders as payment requested (or do it later after approval)
    await CouponOrder.updateMany(
      { _id: { $in: orderIds } },
      { $set: { paymentStatus: "requested" } } // or keep it "un-paid" if actual payment not made yet
    );

    // ✅ Step 4: Update AffiliateEarning
    await AffiliateUsers.findOneAndUpdate(
      { affiliateUser: userId },
      {
        $inc: {
          paymentRequestedAmount: totalAmount,
          withdrawAbleAmount: -totalAmount,
        },
      },
      { new: true }
    );

    return res.status(201).json({
      message: "Affiliate payment request created successfully.",
      paymentRequestId: newPayment._id,
    });
  } catch (error) {
    console.error("Error creating affiliate payment request:", error);
    return res
      .status(500)
      .json({ message: "Server error while processing request." });
  }
};

export const getAffiliatePaymentRequests: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;
  const { couponType } = req.query;

  try {
    const query: any = {};
    // Optionally, if you want to filter orders by coupons created by the logged-in user
    if (tokenPayload?._id && couponType && couponType === "only-me") {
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

  try {
    const orderDetails = await AffiliatePayment.findOne({ _id: id })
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

    return res.status(200).json({
      message: "Order details retrieved successfully",
      result: orderDetails,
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
    // Step 1: Find the payment request
    const paymentRequest = await AffiliatePayment.findById(id);

    if (!paymentRequest) {
      return res.status(404).json({ message: "Payment request not found." });
    }

    if (paymentRequest.status !== "PENDING") {
      return res.status(400).json({
        message: `Payment request is already ${paymentRequest.status.toLowerCase()}.`,
      });
    }

    const amount = paymentRequest.amount;
    const userId = paymentRequest.affiliateUser;

    // Step 2: Update payment request status
    paymentRequest.status = status;
    paymentRequest.resolvedBy = tokenPayload?._id;
    await paymentRequest.save();

    // Step 3: Update earnings and possibly coupon order statuses
    if (status === "APPROVED") {
      // Payment finalized
      await AffiliateUsers.findOneAndUpdate(
        { affiliateUser: userId },
        {
          $inc: {
            paymentRequestedAmount: -amount,
            totalPaidAmount: amount,
          },
        }
      );

      await CouponOrder.updateMany(
        { _id: { $in: paymentRequest.couponOrders } },
        { $set: { paymentStatus: "paid" } }
      );
    } else if (status === "REJECTED") {
      // Reverse the payment request
      await AffiliateUsers.findOneAndUpdate(
        { affiliateUser: userId },
        {
          $inc: {
            paymentRequestedAmount: -amount,
            withdrawAbleAmount: amount,
          },
        }
      );

      await CouponOrder.updateMany(
        { _id: { $in: paymentRequest.couponOrders } },
        { $set: { paymentStatus: "un-paid" } }
      );
    }

    return res.status(200).json({
      message: `Payment request ${status.toLowerCase()} successfully.`,
      status,
    });
  } catch (error) {
    console.error("Error updating payment request status:", error);
    return res
      .status(500)
      .json({ message: "Server error while updating payment request status." });
  }
};
