import { RequestHandler } from "express";
import { Types } from "mongoose";
import Order from "../Models/OrderModel";
import Users from "../Models/UserModels";
import WalletTransaction from "../Models/WalletTransactionModel";
import { AddNewHistory } from "../Utils/HistoryUtils";
import { verifyToken } from "../Utils/JWT";
import {
  addPoints,
  deductPointsStrict,
  ensureReferralCode,
  getWalletHistory,
  hasDeliveredOrder,
  getMinRedeemPoints,
  normaliseReferralCode,
  POINT_VALUE_TAKA,
  REFERRAL_DISCOUNT_PERCENT,
  REFERRER_REWARD_PERCENT,
  resolveReferrer,
  SELF_PURCHASE_REWARD_PERCENT,
  WalletError,
} from "../Utils/ReferralWallet";

const walletRules = (minRedeemPoints: number) => ({
  minRedeemPoints,
  pointValueTaka: POINT_VALUE_TAKA,
  referralDiscountPercent: REFERRAL_DISCOUNT_PERCENT,
  referrerRewardPercent: REFERRER_REWARD_PERCENT,
  selfPurchaseRewardPercent: SELF_PURCHASE_REWARD_PERCENT,
});

/** Wallet summary shared by the customer and admin views. */
const buildWalletSummary = async (userId: any) => {
  const referralCode = await ensureReferralCode(userId);
  const user = await Users.findById(userId)
    .select("walletPoints referredBy referralCodeUsed referralUsedAt")
    .populate("referredBy", "name");
  const id = new Types.ObjectId(String(userId));

  const pendingMatch = {
    walletCreditStatus: "pending",
    walletReversed: { $ne: true },
  };
  const [totals, referredOrders, canRefer, pendingReferral, pendingPurchase] =
    await Promise.all([
      WalletTransaction.aggregate([
        { $match: { userId: id } },
        { $group: { _id: "$type", points: { $sum: "$points" } } },
      ]),
      // Live referred orders (cancelled ones have been reversed).
      Order.countDocuments({ referrerId: id, walletReversed: { $ne: true } }),
      // A code only works once its owner has received an order.
      hasDeliveredOrder(id),
      // Points earned on orders not yet delivered: paid on delivery.
      Order.aggregate([
        { $match: { referrerId: id, ...pendingMatch } },
        { $group: { _id: null, points: { $sum: "$referralRewardPoints" } } },
      ]),
      Order.aggregate([
        { $match: { userId: id, ...pendingMatch } },
        { $group: { _id: null, points: { $sum: "$purchaseRewardPoints" } } },
      ]),
    ]);
  const byType = Object.fromEntries(
    totals.map((t: any) => [t._id, Number(t.points)]),
  );
  const walletPoints = Number(user?.walletPoints ?? 0);
  const minRedeemPoints = await getMinRedeemPoints();

  return {
    referralCode,
    walletPoints,
    canRedeem: walletPoints >= minRedeemPoints,
    hasUsedReferralCode: Boolean(user?.referredBy),
    referralCodeUsed: user?.referralCodeUsed ?? "",
    // First name only: shown to the customer as "linked with …".
    referredByName: String((user?.referredBy as any)?.name ?? "").split(" ")[0],
    referredOrderCount: referredOrders,
    canRefer,
    pendingReferralPoints: Number(pendingReferral[0]?.points ?? 0),
    pendingPurchasePoints: Number(pendingPurchase[0]?.points ?? 0),
    totalReferralEarned:
      (byType.REFERRAL_EARN ?? 0) + (byType.REFERRAL_REVERSAL ?? 0),
    totalPurchaseEarned:
      (byType.PURCHASE_EARN ?? 0) + (byType.PURCHASE_REVERSAL ?? 0),
    totalRedeemed: -((byType.REDEEM ?? 0) + (byType.REDEEM_REFUND ?? 0)),
    rules: walletRules(minRedeemPoints),
  };
};

/* ------------------------------- customer ------------------------------ */

export const getMyWallet: RequestHandler = async (req, res) => {
  try {
    const result = await buildWalletSummary(req.body.tokenPayload?._id);
    res.status(200).json({ success: true, message: "Wallet retrieved", result });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error?.message });
  }
};

export const getMyWalletHistory: RequestHandler = async (req, res) => {
  try {
    const result = await getWalletHistory(
      req.body.tokenPayload?._id,
      Number(req.query.page) || 1,
      Number(req.query.limit) || 20,
    );
    res.status(200).json({ success: true, message: "History retrieved", result });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error?.message });
  }
};

/**
 * Checkout pre-check. Public (guest checkout uses it too); when a customer
 * token is sent, the "own code" and "already used" rules are checked as well.
 * The order endpoint repeats every check, so this is advisory only.
 */
export const validateReferralCode: RequestHandler = async (req, res) => {
  const code = normaliseReferralCode(req.params.code);
  try {
    let buyer: any = null;
    const token = req.headers.authorization?.split("Bearer ")[1];
    if (token) {
      try {
        const payload: any = await verifyToken(token);
        buyer = await Users.findById(payload?._id).select(
          "_id mobileNumber referredBy",
        );
      } catch {
        buyer = null; // expired/invalid token: validate as a guest
      }
    }
    const phone = typeof req.query.phone === "string" ? req.query.phone : "";
    if (!buyer && phone) {
      buyer = (await Users.findOne({ mobileNumber: phone }).select(
        "_id mobileNumber referredBy",
      )) ?? { _id: null, mobileNumber: phone, referredBy: null };
    }

    const referrer = await resolveReferrer(code, buyer);
    res.status(200).json({
      success: true,
      message: `Referral code applied: ${REFERRAL_DISCOUNT_PERCENT}% off`,
      result: {
        referralCode: code,
        referrerName: String(referrer.name ?? "").split(" ")[0],
        discountPercent: REFERRAL_DISCOUNT_PERCENT,
      },
    });
  } catch (error: any) {
    if (error instanceof WalletError) {
      return res.status(200).json({ success: false, message: error.message });
    }
    res.status(500).json({ success: false, message: "Could not check code" });
  }
};

/* -------------------------------- admin -------------------------------- */

export const adminGetUserWallet: RequestHandler = async (req, res) => {
  const { userId } = req.params;
  if (!Types.ObjectId.isValid(userId)) {
    return res.status(400).json({ success: false, message: "Invalid user id" });
  }
  try {
    const [summary, history] = await Promise.all([
      buildWalletSummary(userId),
      getWalletHistory(
        userId,
        Number(req.query.page) || 1,
        Number(req.query.limit) || 20,
      ),
    ]);
    res.status(200).json({
      success: true,
      message: "Wallet retrieved",
      result: { ...summary, history },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error?.message });
  }
};

/** Manual correction by an admin; positive adds, negative removes. */
export const adminAdjustUserWallet: RequestHandler = async (req, res) => {
  const { userId } = req.params;
  const { tokenPayload, points, note } = req.body;
  const amount = Math.trunc(Number(points));
  if (!Types.ObjectId.isValid(userId) || !amount) {
    return res
      .status(400)
      .json({ success: false, message: "Enter a non-zero whole number of points" });
  }
  if (!String(note ?? "").trim()) {
    return res
      .status(400)
      .json({ success: false, message: "A reason is required" });
  }
  try {
    const meta = {
      type: "ADMIN_ADJUSTMENT" as const,
      note: String(note).trim(),
    };
    const balance =
      amount > 0
        ? await addPoints(userId, amount, meta)
        : await deductPointsStrict(userId, -amount, meta);
    if (balance === null) {
      return res.status(400).json({
        success: false,
        message: "User not found or not enough points to remove",
      });
    }
    await AddNewHistory({
      userId: tokenPayload?._id,
      title: "Wallet Adjustment",
      descriptions: `Adjusted wallet of user <strong>${userId}</strong> by <strong>${amount}</strong> points. Reason: ${meta.note}`,
    });
    res.status(200).json({
      success: true,
      message: "Wallet updated",
      result: { walletPoints: balance },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error?.message });
  }
};
