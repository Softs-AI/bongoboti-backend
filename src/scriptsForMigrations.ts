import Order from "./Models/OrderModel";
import Product from "./Models/ProductsModel";
import Review from "./Models/ReviewsModel";
import Users from "./Models/UserModels";
import {
  addOrderToUserStats,
  emptyUserOrderStats,
  UserOrderStats,
} from "./Utils/UserOrderStats";
import { buildReviewSlug, nextReviewIndex } from "./Utils/reviewSlug";

// Same buckets as live updates (see Utils/UserOrderStats).
const emptyStats = emptyUserOrderStats;
const addOrderToStats = addOrderToUserStats;
type UserStats = UserOrderStats;

/** 1% purchase points for a delivered order: goods total after discounts. */
const purchasePointsForOrder = (order: any) => {
  const { percentOf, SELF_PURCHASE_REWARD_PERCENT } = require("./Utils/ReferralWallet");
  const base =
    Number(order.productPrice || 0) -
    Number(order.discount || 0) -
    Number(order.offerDiscount || 0);
  return percentOf(base, SELF_PURCHASE_REWARD_PERCENT) as number;
};

/**
 * Recalculates every customer's order stats from their orders, and gives each
 * delivered order its 1% purchase points if it hasn't had them yet.
 *
 * Safe to re-run: stats are rebuilt from scratch, and an order only earns
 * points once (`purchaseRewardPoints` on the order + its PURCHASE_EARN ledger
 * row both mark it as paid). With `dryRun` nothing is written; it only reports.
 */
export const resetAndRecalculateUserStats = async ({
  dryRun = false,
}: { dryRun?: boolean } = {}) => {
  const { addPoints, SELF_PURCHASE_REWARD_PERCENT } = require("./Utils/ReferralWallet");
  const WalletTransaction = require("./Models/WalletTransactionModel").default;

  try {
    console.log(dryRun ? "DRY RUN — nothing will be written" : "LIVE RUN");

    // 1️⃣ Rebuild stats in memory from all orders
    const allOrders = await Order.find({})
      .select(
        "_id orderId userId orderStatus totalAmount productPrice discount offerDiscount purchaseRewardPoints",
      )
      .lean();
    console.log(`Processing ${allOrders.length} orders...`);

    const statsByUser = new Map<string, UserStats>();
    for (const order of allOrders as any[]) {
      if (!order.userId) continue;
      const key = String(order.userId);
      if (!statsByUser.has(key)) statsByUser.set(key, emptyStats());
      addOrderToStats(statsByUser.get(key)!, order);
    }

    // Only users that still exist get stats written.
    const existingUserIds = new Set(
      (
        await Users.find({ _id: { $in: Array.from(statsByUser.keys()) } })
          .select("_id")
          .lean()
      ).map((u: any) => String(u._id)),
    );

    // 2️⃣ Reset everyone, then write the rebuilt stats in bulk
    if (!dryRun) {
      await Users.updateMany({}, { $set: emptyStats() });
      console.log("Reset all users' order stats");

      const ops = Array.from(statsByUser.entries())
        .filter(([userId]) => existingUserIds.has(userId))
        .map(([userId, stats]) => ({
          updateOne: { filter: { _id: userId }, update: { $set: stats } },
        }));
      for (let i = 0; i < ops.length; i += 500) {
        await Users.bulkWrite(ops.slice(i, i + 500), { ordered: false });
      }
      console.log(`User stats recalculated for ${ops.length} customers`);
    } else {
      console.log(`Would recalculate stats for ${existingUserIds.size} customers`);
    }

    // 3️⃣ 1% purchase points for delivered orders not yet rewarded
    const delivered = (allOrders as any[]).filter(
      (o) =>
        o.orderStatus === "Delivered" &&
        o.userId &&
        existingUserIds.has(String(o.userId)) &&
        !(Number(o.purchaseRewardPoints) > 0),
    );
    const alreadyInLedger = new Set(
      (
        await WalletTransaction.find({
          type: "PURCHASE_EARN",
          orderId: { $in: delivered.map((o) => o.orderId) },
        })
          .select("orderId")
          .lean()
      ).map((t: any) => t.orderId),
    );

    let rewardedOrders = 0;
    let totalPoints = 0;
    const rewardedUsers = new Set<string>();
    for (const order of delivered) {
      if (alreadyInLedger.has(order.orderId)) continue;
      const points = purchasePointsForOrder(order);
      if (points <= 0) continue;

      if (!dryRun) {
        // Claim the order first so a concurrent/duplicate run can't pay twice.
        const claimed = await Order.updateOne(
          {
            _id: order._id,
            $or: [
              { purchaseRewardPoints: { $exists: false } },
              { purchaseRewardPoints: { $lte: 0 } },
            ],
          },
          { $set: { purchaseRewardPoints: points } },
        );
        if (claimed.modifiedCount !== 1) continue;
        await addPoints(order.userId, points, {
          type: "PURCHASE_EARN",
          orderId: order.orderId,
          note: `${SELF_PURCHASE_REWARD_PERCENT}% of delivered order ${order.orderId}`,
        });
      }
      rewardedOrders += 1;
      totalPoints += points;
      rewardedUsers.add(String(order.userId));
    }

    console.log(
      `${dryRun ? "Would credit" : "Credited"} ${totalPoints} points for ${rewardedOrders} delivered orders across ${rewardedUsers.size} customers`,
    );
    return {
      orders: allOrders.length,
      customersWithOrders: existingUserIds.size,
      rewardedOrders,
      totalPoints,
      rewardedCustomers: rewardedUsers.size,
    };
  } catch (err) {
    console.error("Error:", err);
    throw err;
  }
};

export const addDefaultFaqController = async () => {
  try {
    // 1. Find products without FAQs
    const products = await Product.find({
      $or: [{ faqs: { $exists: false } }, { faqs: { $size: 1 } }],
    }).select("_id name discountPrice");

    if (!products.length) {
      console.log("No products found without FAQs.");
    }

    console.log("products", products);

    // 2. Prepare bulk operations
    const bulkOps = products.map((product: any) => ({
      updateOne: {
        filter: { _id: product._id },
        update: {
          $set: {
            faqs: [],
          },
        },
      },
    }));

    console.log("Default FAQs added successfully.");

    // 3. Execute bulk update
    const result = await Product.bulkWrite(bulkOps);
    console.log("Bulk update result:", result);
  } catch (error) {
    console.error("FAQ update error:", error);
  }
};


/**
 * Gives a slug to every review written before slugs existed.
 *
 * Numbered oldest-first per product, so the ordering a visitor sees matches the
 * order the reviews were left in. Reviews that already have one are left alone
 * and counted into the sequence, which makes this safe to re-run — and safe to
 * run while the site is live, since new reviews slug themselves.
 *
 * Reviews whose product has been deleted, or whose product has no slug, cannot
 * be given one; they are reported rather than skipped silently.
 */
export const backfillReviewSlugs = async () => {
  const reviews = await Review.find({})
    .select("slug productId createdAt")
    .sort({ createdAt: 1 })
    .lean();

  console.log(`Checking ${reviews.length} reviews...`);

  const productSlugs = new Map<string, string>();
  const issuedByProduct = new Map<string, string[]>();
  let updated = 0;
  let orphaned = 0;

  for (const review of reviews as any[]) {
    const productKey = String(review.productId ?? "");
    if (!productKey) {
      orphaned += 1;
      continue;
    }

    if (!productSlugs.has(productKey)) {
      const product = await Product.findById(productKey).select("slug").lean();
      productSlugs.set(productKey, (product as any)?.slug ?? "");
      // Seed from what is already in the database so a re-run, or a review
      // added while this is running, cannot have its number reused.
      const existing = await Review.find({ productId: productKey })
        .select("slug")
        .lean();
      issuedByProduct.set(
        productKey,
        (existing as any[]).map((item) => item.slug).filter(Boolean),
      );
    }

    const productSlug = productSlugs.get(productKey) ?? "";
    if (!productSlug) {
      orphaned += 1;
      continue;
    }

    if (review.slug) continue;

    const issued = issuedByProduct.get(productKey) ?? [];
    const slug = buildReviewSlug(productSlug, nextReviewIndex(issued, productSlug));

    await Review.updateOne({ _id: review._id }, { $set: { slug } });
    issued.push(slug);
    issuedByProduct.set(productKey, issued);
    updated += 1;
  }

  console.log(
    `Backfilled ${updated} review slugs. ${orphaned} could not be slugged (missing or slugless product).`,
  );

  return { updated, orphaned, total: reviews.length };
};

/**
 * Gives every account created before the referral system its 6-character code.
 * Safe to re-run: users that already have a code are skipped. (Codes are also
 * assigned lazily the first time a customer opens their wallet.)
 */
export const backfillReferralCodes = async () => {
  const { ensureReferralCode } = require("./Utils/ReferralWallet");
  const users = await Users.find({
    $or: [{ referralCode: { $exists: false } }, { referralCode: null }],
  }).select("_id");
  console.log(`Assigning referral codes to ${users.length} users...`);
  for (const user of users) {
    await ensureReferralCode(user._id);
  }
  console.log("Referral code backfill done");
};

/**
 * Gives every customer a new mixed letters+digits referral code (e.g. K7QM3X).
 * Customers that already have one keep it. An old code (digits-only) is kept
 * in `legacyReferralCodes`, so codes already shared keep working.
 * Safe to re-run. With `dryRun` nothing is written.
 */
export const regenerateMixedReferralCodes = async ({
  dryRun = false,
}: { dryRun?: boolean } = {}) => {
  const { isMixedReferralCode, randomReferralCode } = require("./Utils/ReferralWallet");

  const all = await Users.find({})
    .select("_id referralCode legacyReferralCodes")
    .lean();

  // Every code anyone holds now or held before, so new ones never collide.
  const taken = new Set<string>();
  for (const u of all as any[]) {
    if (u.referralCode) taken.add(u.referralCode);
    (u.legacyReferralCodes ?? []).forEach((c: string) => taken.add(c));
  }

  const ops: any[] = [];
  let keptOld = 0;
  for (const u of all as any[]) {
    if (isMixedReferralCode(u.referralCode)) continue;
    let code = randomReferralCode();
    while (taken.has(code)) code = randomReferralCode();
    taken.add(code);
    const update: any = { $set: { referralCode: code } };
    if (u.referralCode) {
      update.$addToSet = { legacyReferralCodes: u.referralCode };
      keptOld += 1;
    }
    ops.push({ updateOne: { filter: { _id: u._id }, update } });
  }

  console.log(
    `${dryRun ? "Would assign" : "Assigning"} ${ops.length} new codes (${keptOld} old codes kept as aliases, ${all.length - ops.length} already mixed)`,
  );
  if (!dryRun) {
    for (let i = 0; i < ops.length; i += 500) {
      await Users.bulkWrite(ops.slice(i, i + 500), { ordered: false });
    }
  }
  return { customers: all.length, newCodes: ops.length, oldCodesKept: keptOld };
};
