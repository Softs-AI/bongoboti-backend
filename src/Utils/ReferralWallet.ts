import { Types } from "mongoose";
import ShopSettings from "../AdminModels/ShopSettingsModel";
import Order from "../Models/OrderModel";
import Users from "../Models/UserModels";
import WalletTransaction, {
  WalletTransactionType,
} from "../Models/WalletTransactionModel";
import { normaliseBdPhone } from "./phoneNumber";

/**
 * Referral & wallet rules.
 *
 *  - Every customer owns a unique 6-character referral code (A–Z, 0–9).
 *  - A customer may use somebody else's code ONCE, on their first referred
 *    order: that order gets 5% off and the code's owner earns 5% as points.
 *  - From then on the two are linked for life: every later order the
 *    customer places earns the referrer 5% as points (no discount, no code).
 *  - Every order also earns its buyer 1% of the cart value as points.
 *  - A code only works once its owner has at least one delivered order, so
 *    a fresh account can't hand out discounts before buying anything itself.
 *  - Earned points (referral and purchase) are worked out when the order is
 *    placed but only land in the wallets once it is Delivered; until then
 *    they are "pending" on the order (walletCreditStatus: "pending").
 *  - 1 point = 1 taka. Points can be redeemed once a wallet holds the
 *    minimum set in Shop Settings (minRedeemPoints, 100 by default).
 *  - If the order is cancelled or returned everything is undone: redeemed
 *    points go back, earned points are taken back from both wallets (or, if
 *    still pending, never paid), and the buyer may use a referral code again.
 */
export const REFERRAL_DISCOUNT_PERCENT = 5;
export const REFERRER_REWARD_PERCENT = 5;
export const SELF_PURCHASE_REWARD_PERCENT = 1;
/** Used until an admin sets Shop Settings → minRedeemPoints. */
export const DEFAULT_MIN_REDEEM_POINTS = 100;

// Read on every wallet view and order, so kept for a short while.
let minRedeemCache: { value: number; at: number } | null = null;
const MIN_REDEEM_CACHE_MS = 30 * 1000;

/** The current redeem minimum from Shop Settings. */
export const getMinRedeemPoints = async (): Promise<number> => {
  if (minRedeemCache && Date.now() - minRedeemCache.at < MIN_REDEEM_CACHE_MS) {
    return minRedeemCache.value;
  }
  let value = DEFAULT_MIN_REDEEM_POINTS;
  try {
    const settings = await ShopSettings.findOne()
      .select("minRedeemPoints")
      .lean();
    const saved = Math.floor(Number((settings as any)?.minRedeemPoints));
    if (saved >= 1) value = saved;
  } catch {
    /* keep the default */
  }
  minRedeemCache = { value, at: Date.now() };
  return value;
};

/** Call after Shop Settings change so the new minimum applies at once. */
export const clearMinRedeemPointsCache = () => {
  minRedeemCache = null;
};
export const POINT_VALUE_TAKA = 1;

/** Statuses after which an order's wallet effects are rolled back. */
export const WALLET_REVERSAL_STATUSES = [
  "Cancelled",
  "Duplicate Order",
  "Delivery Failed",
  "Refunded",
  "Return",
  "Paid Return",
];

/** Statuses at which an order's pending points are paid into the wallets. */
export const WALLET_CREDIT_STATUSES = ["Delivered", "Completed"];

/** True once the customer has received at least one order. */
export const hasDeliveredOrder = async (userId: any) =>
  Boolean(
    userId &&
      (await Order.exists({
        userId,
        orderStatus: { $in: WALLET_CREDIT_STATUSES },
      })),
  );

export const REFERRAL_NOT_ACTIVE_MESSAGE =
  "This referral code isn't active yet. It works once its owner has received their first order.";

/** A problem the customer can fix; surfaced as HTTP 400 with `message`. */
export class WalletError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WalletError";
  }
}

/* ------------------------------- codes -------------------------------- */

// Letters and digits, minus the look-alikes (0/O, 1/I/L) so a code read out
// over the phone or typed from a screenshot is never ambiguous.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const REFERRAL_CODE_LENGTH = 6;
/** Accepted on input: any 6 letters/digits (older codes are all digits). */
export const REFERRAL_CODE_PATTERN = /^[A-Z0-9]{6}$/;

const CODE_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ";
const CODE_DIGITS = "23456789";

/** New-style codes always mix letters and digits, e.g. K7QM3X. */
export const isMixedReferralCode = (code?: string | null) =>
  typeof code === "string" &&
  REFERRAL_CODE_PATTERN.test(code) &&
  /[A-Z]/.test(code) &&
  /[0-9]/.test(code);

export const randomReferralCode = () => {
  const { randomInt } = require("crypto");
  // Draw until the code has at least one letter and one digit (a couple of
  // tries at most — ~70% of draws already qualify).
  for (;;) {
    let code = "";
    for (let i = 0; i < REFERRAL_CODE_LENGTH; i++) {
      code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
    }
    if (isMixedReferralCode(code)) return code;
  }
};

/** True when `code` is anyone's current or former referral code. */
export const isReferralCodeTaken = async (code: string) =>
  Boolean(
    await Users.exists({
      $or: [{ referralCode: code }, { legacyReferralCodes: code }],
    }),
  );

export const generateUniqueReferralCode = async (): Promise<string> => {
  for (let attempt = 0; attempt < 30; attempt++) {
    const code = randomReferralCode();
    if (!(await isReferralCodeTaken(code))) return code;
  }
  throw new Error("Could not generate a unique referral code");
};

/** Gives older accounts (created before referrals) their code on first need. */
export const ensureReferralCode = async (userId: any): Promise<string> => {
  const user = await Users.findById(userId).select("referralCode");
  if (!user) throw new Error("User not found");
  if (user.referralCode) return user.referralCode;

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = await generateUniqueReferralCode();
    try {
      const updated = await Users.findOneAndUpdate(
        {
          _id: userId,
          $or: [{ referralCode: { $exists: false } }, { referralCode: null }],
        },
        { $set: { referralCode: code } },
        { new: true },
      ).select("referralCode");
      // Lost a race to another request that set a code first: use theirs.
      if (!updated) {
        const fresh = await Users.findById(userId).select("referralCode");
        return fresh?.referralCode ?? code;
      }
      return updated.referralCode;
    } catch (error: any) {
      // Duplicate key: another user took this code between check and write.
      if (error?.code !== 11000) throw error;
    }
  }
  throw new Error("Could not assign a referral code");
};

/** Codes are stored upper-case; customers may type them in any case. */
export const normaliseReferralCode = (value: unknown): string =>
  typeof value === "string" ? value.replace(/\s+/g, "").toUpperCase() : "";

/* ----------------------------- validation ----------------------------- */

/**
 * Checks `code` can be used by `buyer`. `buyer` may be null for the public
 * pre-check (a visitor not yet identified); the self/used checks then wait
 * until the order is placed.
 */
export const resolveReferrer = async (
  code: string,
  buyer?: { _id: any; mobileNumber?: string; referredBy?: any } | null,
) => {
  if (!REFERRAL_CODE_PATTERN.test(code)) {
    throw new WalletError("Referral code must be 6 letters or numbers");
  }

  // Current code first, then any older code the customer had.
  const referrer =
    (await Users.findOne({ referralCode: code }).select(
      "_id name mobileNumber isSuspended referralCode",
    )) ??
    (await Users.findOne({ legacyReferralCodes: code }).select(
      "_id name mobileNumber isSuspended referralCode",
    ));
  if (!referrer) throw new WalletError("Invalid referral code");
  if (referrer.isSuspended) throw new WalletError("Invalid referral code");
  if (!(await hasDeliveredOrder(referrer._id))) {
    throw new WalletError(REFERRAL_NOT_ACTIVE_MESSAGE);
  }

  if (buyer) {
    const sameAccount = String(referrer._id) === String(buyer._id);
    const buyerPhone = normaliseBdPhone(buyer.mobileNumber);
    const samePhone =
      Boolean(buyerPhone) &&
      buyerPhone === normaliseBdPhone(referrer.mobileNumber);
    if (sameAccount || samePhone) {
      throw new WalletError("You can't use your own referral code");
    }
    if (buyer.referredBy) {
      throw new WalletError(
        "You've already used a referral code. The 5% discount is for the first referred order only.",
      );
    }
  }

  return referrer;
};

/**
 * The referrer a customer is linked to for life (set when they first used a
 * code). Returns null if there is none, or it can no longer earn.
 */
export const findLifetimeReferrer = async (buyer?: {
  _id: any;
  referredBy?: any;
} | null) => {
  if (!buyer?.referredBy) return null;
  const referrerId = buyer.referredBy?._id ?? buyer.referredBy;
  if (String(referrerId) === String(buyer._id)) return null;
  const referrer = await Users.findById(referrerId).select(
    "_id name isSuspended referralCode",
  );
  if (!referrer || referrer.isSuspended) return null;
  return referrer;
};

/* ------------------------------- amounts ------------------------------ */

/** Whole taka / whole points, never rounded up in the customer's favour. */
export const percentOf = (base: number, percent: number) =>
  Math.max(0, Math.floor((Math.max(0, base) * percent) / 100));

/**
 * How many points can be redeemed on an order.
 * `requested` is what the customer asked for, `cap` the most the order can
 * absorb (goods total after other discounts — delivery is always paid).
 */
export const resolveRedeemPoints = (
  balance: number,
  requested: number,
  cap: number,
  minRedeemPoints: number,
) => {
  const wanted = Math.floor(Number(requested) || 0);
  if (wanted <= 0) return 0;
  if (balance < minRedeemPoints) {
    throw new WalletError(
      `You need at least ${minRedeemPoints} points to redeem`,
    );
  }
  return Math.max(0, Math.min(wanted, Math.floor(balance), Math.floor(cap)));
};

/* ------------------------------- ledger ------------------------------- */

interface TxnMeta {
  type: WalletTransactionType;
  orderId?: string;
  relatedUserId?: any;
  note?: string;
}

const recordTxn = (userId: any, points: number, balanceAfter: number, meta: TxnMeta) =>
  WalletTransaction.create({
    userId,
    type: meta.type,
    points,
    balanceAfter,
    orderId: meta.orderId ?? "",
    relatedUserId: meta.relatedUserId ?? null,
    note: meta.note ?? "",
  });

export const addPoints = async (userId: any, points: number, meta: TxnMeta) => {
  if (points <= 0) return null;
  const user = await Users.findByIdAndUpdate(
    userId,
    { $inc: { walletPoints: points } },
    { new: true },
  ).select("walletPoints");
  if (!user) return null;
  await recordTxn(userId, points, user.walletPoints, meta);
  return user.walletPoints as number;
};

/**
 * Atomically takes exactly `points`; returns null (and changes nothing) if the
 * wallet holds fewer — two concurrent orders can never both spend the same
 * points.
 */
export const deductPointsStrict = async (
  userId: any,
  points: number,
  meta: TxnMeta,
) => {
  if (points <= 0) return null;
  const user = await Users.findOneAndUpdate(
    { _id: userId, walletPoints: { $gte: points } },
    { $inc: { walletPoints: -points } },
    { new: true },
  ).select("walletPoints");
  if (!user) return null;
  await recordTxn(userId, -points, user.walletPoints, meta);
  return user.walletPoints as number;
};

/** Takes up to `points`, never below zero; returns what was actually taken. */
const deductPointsUpTo = async (userId: any, points: number, meta: TxnMeta) => {
  if (points <= 0) return 0;
  const before = await Users.findOneAndUpdate({ _id: userId }, [
    {
      $set: {
        walletPoints: {
          $max: [0, { $subtract: [{ $ifNull: ["$walletPoints", 0] }, points] }],
        },
      },
    },
  ]).select("walletPoints"); // returns the document as it was before the update
  if (!before) return 0;
  const taken = Math.min(Number(before.walletPoints ?? 0), points);
  if (taken > 0) {
    await recordTxn(userId, -taken, Number(before.walletPoints) - taken, meta);
  }
  return taken;
};

/* ------------------------- referral use claim ------------------------- */

/** One-time claim: succeeds only while the buyer has not used a code yet. */
export const claimReferralUse = async (
  buyerId: any,
  referrerId: any,
  code: string,
) => {
  const result = await Users.updateOne(
    { _id: buyerId, referredBy: null },
    {
      $set: {
        referredBy: referrerId,
        referralCodeUsed: code,
        referralUsedAt: new Date(),
      },
    },
  );
  return result.modifiedCount === 1;
};

export const releaseReferralUse = async (buyerId: any, referrerId: any) => {
  await Users.updateOne(
    { _id: buyerId, referredBy: referrerId },
    { $set: { referredBy: null, referralCodeUsed: "", referralUsedAt: null } },
  );
};

/* ------------------------------ reversal ------------------------------ */

/**
 * Undoes an order's wallet effects. Safe to call repeatedly: the first call
 * flips `walletReversed`, later ones find nothing to do.
 */
export const reverseOrderWalletEffects = async (orderRef: {
  _id: any;
}): Promise<void> => {
  const order = await Order.findOneAndUpdate(
    {
      _id: orderRef._id,
      walletReversed: { $ne: true },
      $or: [
        { pointsRedeemed: { $gt: 0 } },
        { referralRewardPoints: { $gt: 0 } },
        { referralDiscount: { $gt: 0 } },
        { purchaseRewardPoints: { $gt: 0 } },
      ],
    },
    { $set: { walletReversed: true } },
  );
  if (!order) return;

  // Points still pending were never paid, so there is nothing to take back.
  // Orders from before pending points ("" status) were paid when placed.
  const wasCredited = order.walletCreditStatus !== "pending";

  const redeemed = Number(order.pointsRedeemed ?? 0);
  if (redeemed > 0) {
    await addPoints(order.userId, redeemed, {
      type: "REDEEM_REFUND",
      orderId: order.orderId,
      note: `Points returned: order ${order.orderId} was not completed`,
    });
  }

  const reward = Number(order.referralRewardPoints ?? 0);
  if (wasCredited && reward > 0 && order.referrerId) {
    await deductPointsUpTo(order.referrerId, reward, {
      type: "REFERRAL_REVERSAL",
      orderId: order.orderId,
      relatedUserId: order.userId,
      note: `Referral points removed: order ${order.orderId} was not completed`,
    });
  }

  const purchaseReward = Number(order.purchaseRewardPoints ?? 0);
  if (wasCredited && purchaseReward > 0) {
    await deductPointsUpTo(order.userId, purchaseReward, {
      type: "PURCHASE_REVERSAL",
      orderId: order.orderId,
      note: `Purchase points removed: order ${order.orderId} was not completed`,
    });
  }

  if (Number(order.referralDiscount ?? 0) > 0 && order.referrerId) {
    await releaseReferralUse(order.userId, order.referrerId);
  }
};

/* ------------------------------- credit ------------------------------- */

/**
 * Pays an order's pending points into the buyer's and referrer's wallets.
 * Runs once: the first call flips the order from "pending" to "credited";
 * a cancelled/returned order (walletReversed) is never paid.
 */
export const creditOrderWalletRewards = async (orderRef: {
  _id: any;
}): Promise<void> => {
  const order = await Order.findOneAndUpdate(
    {
      _id: orderRef._id,
      walletCreditStatus: "pending",
      walletReversed: { $ne: true },
    },
    { $set: { walletCreditStatus: "credited", walletCreditedAt: new Date() } },
    { new: true },
  );
  if (!order) return;

  const purchaseReward = Number(order.purchaseRewardPoints ?? 0);
  if (purchaseReward > 0 && order.userId) {
    await addPoints(order.userId, purchaseReward, {
      type: "PURCHASE_EARN",
      orderId: order.orderId,
      note: `${SELF_PURCHASE_REWARD_PERCENT}% of order ${order.orderId} (delivered)`,
    });
  }

  const reward = Number(order.referralRewardPoints ?? 0);
  if (reward > 0 && order.referrerId) {
    const referrer = await Users.findById(order.referrerId).select("isSuspended");
    if (referrer && !referrer.isSuspended) {
      await addPoints(order.referrerId, reward, {
        type: "REFERRAL_EARN",
        orderId: order.orderId,
        relatedUserId: order.userId,
        note:
          order.referralType === "FIRST"
            ? `${REFERRER_REWARD_PERCENT}% of order ${order.orderId} placed with your referral code (delivered)`
            : `${REFERRER_REWARD_PERCENT}% of order ${order.orderId} by a customer you referred (delivered)`,
      });
    }
  }
};

/**
 * Call after any order status change: Delivered/Completed pays the pending
 * points, Cancelled/Returned and the like undoes the order's wallet effects.
 * Both sides run at most once per order.
 */
export const syncOrderWalletWithStatus = async (order: {
  _id: any;
  orderStatus?: string;
} | null) => {
  if (!order?._id || !order.orderStatus) return;
  try {
    if (WALLET_CREDIT_STATUSES.includes(order.orderStatus)) {
      await creditOrderWalletRewards(order);
    } else if (WALLET_REVERSAL_STATUSES.includes(order.orderStatus)) {
      await reverseOrderWalletEffects(order);
    }
  } catch (error) {
    // A wallet hiccup must never fail the status update itself.
    console.error("Wallet sync failed for order", String(order._id), error);
  }
};

/* ------------------------------ read side ----------------------------- */

export const getWalletHistory = async (
  userId: any,
  page = 1,
  limit = 20,
) => {
  const safeLimit = Math.min(Math.max(limit, 1), 100);
  const safePage = Math.max(page, 1);
  const filter = { userId: new Types.ObjectId(String(userId)) };
  const [items, total] = await Promise.all([
    WalletTransaction.find(filter)
      .sort({ createdAt: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
    WalletTransaction.countDocuments(filter),
  ]);
  return { items, total, page: safePage, limit: safeLimit };
};
