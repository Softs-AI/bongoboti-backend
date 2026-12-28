import { RequestHandler } from "express";
import { Types } from "mongoose";
import IncompleteOrders from "../AdminModels/IncompleteOrderModel";
import MessengerCase from "../AdminModels/MessengerCaseModel";
import MessengerConversation from "../AdminModels/MessengerConversationModel";
import Cart from "../Models/CardModel";
import { BongobotikaChatSession } from "../Models/BongobotikaChatModel";
import Order from "../Models/OrderModel";
import Review from "../Models/ReviewsModel";
import Users from "../Models/UserModels";
import Wishlist from "../Models/WishlistModels";
import { ensureReferralCode } from "../Utils/ReferralWallet";

/*
 * Everything the admin customer page shows, in one call: the account, every
 * order with its items, what they buy, where they ship to, and their other
 * activity (reviews, wishlist, cart, Bongobotika, abandoned checkouts).
 */

/** Orders that never turned into a sale. */
const LOST_STATUSES = new Set([
  "Cancelled",
  "Refunded",
  "Delivery Failed",
  "Duplicate Order",
  "Refund Request Accepted",
]);
const DELIVERED = "Delivered";

const DAY = 24 * 60 * 60 * 1000;

const round = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

/** What Messenger knows of them. Their chat is found by an order made in it. */
const messengerOf = async (orders: any[]) => {
  const chat = orders.length
    ? await MessengerConversation.findOne({ orders: { $in: orders.map((o) => o._id) } }).sort({ lastMessageAt: -1 }).select("memory conduct assignedTo lastMessageAt").lean()
    : null;
  if (!chat) return null;
  const cases = await MessengerCase.find({ conversationId: chat._id }).sort({ openedAt: -1 }).limit(10).select("reason openedAt closedAt closedBy").lean();
  return {
    conversationId: String(chat._id),
    lastMessageAt: chat.lastMessageAt,
    assignedTo: chat.assignedTo?.name ?? "",
    rating: chat.conduct?.rating ?? null,
    summary: chat.memory?.summary ?? "",
    facts: (chat.memory?.facts ?? []).map((f) => f.text),
    mood: chat.memory?.mood ?? "",
    stage: chat.memory?.stage ?? "",
    cases,
  };
};

/** Last 10 digits, so 8801…, +8801… and 01… match. */
const phoneKey = (phone?: string) => String(phone ?? "").replace(/\D/g, "").slice(-10);

export const adminGetCustomerProfile: RequestHandler = async (req, res) => {
  const { userId } = req.params;
  if (!Types.ObjectId.isValid(userId)) {
    return res.status(400).json({ status: false, message: "Invalid customer id" });
  }

  try {
    const user: any = await Users.findById(userId)
      .select("-password -otp -otpExpiresAt")
      .populate("referredBy", "name mobileNumber referralCode")
      .lean();
    if (!user) {
      return res.status(404).json({ status: false, message: "Customer not found" });
    }
    if (!user.referralCode) {
      try {
        user.referralCode = await ensureReferralCode(user._id);
      } catch {
        /* shown as "—" */
      }
    }

    const userObjectId = new Types.ObjectId(userId);
    const phone = phoneKey(user.mobileNumber);

    const [orders, reviews, wishlist, cart, chatSessions, incomplete, referredCount] =
      await Promise.all([
        Order.find({ userId: userObjectId })
          .select(
            "orderId name phoneNumber email division district deliveryAddress paymentMethod orderStatus products productPrice deliveryCharge totalAmount paidAmount dueAmount discount couponDiscount adminDiscount offerDiscount flatOfferDiscount cartOfferDiscount referralDiscount pointsRedeemed offerLabel courierTracking createdAt updatedAt isPreOrder orderType createdBy",
          )
          .sort({ createdAt: -1 })
          .lean(),
        Review.find({ reviewerId: userId })
          .select("productId rating reviewMessage reviewImage isApproved createdAt")
          .populate("productId", "name slug mainImageUrl")
          .sort({ createdAt: -1 })
          .limit(50)
          .lean(),
        Wishlist.find({ userId: userObjectId })
          .populate("productId", "name slug mainImageUrl price discountPrice isAvailable")
          .sort({ createdAt: -1 })
          .limit(50)
          .lean(),
        Cart.find({ userId: userObjectId })
          .populate("productId", "name slug mainImageUrl price discountPrice isAvailable")
          .sort({ updatedAt: -1 })
          .limit(50)
          .lean(),
        BongobotikaChatSession.countDocuments({ userId: userObjectId }),
        phone
          ? IncompleteOrders.find({ phoneNumber: { $regex: `${phone}$` } })
              .select("name phoneNumber status products createdAt")
              .sort({ createdAt: -1 })
              .limit(20)
              .lean()
          : Promise.resolve([]),
        Users.countDocuments({ referredBy: userObjectId }),
      ]);

    /* ---------------- order stats */
    const statusMap = new Map<string, { status: string; count: number; amount: number }>();
    let deliveredCount = 0;
    let deliveredAmount = 0;
    let lostCount = 0;
    let openCount = 0;
    let openAmount = 0;
    let totalDiscount = 0;
    let itemsBought = 0;

    for (const order of orders as any[]) {
      const status = order.orderStatus || "Pending";
      const amount = Number(order.totalAmount) || 0;
      const entry = statusMap.get(status) ?? { status, count: 0, amount: 0 };
      entry.count += 1;
      entry.amount += amount;
      statusMap.set(status, entry);

      if (status === DELIVERED) {
        deliveredCount += 1;
        deliveredAmount += amount;
      } else if (LOST_STATUSES.has(status)) {
        lostCount += 1;
      } else {
        openCount += 1;
        openAmount += amount;
      }

      if (!LOST_STATUSES.has(status)) {
        totalDiscount +=
          (Number(order.discount) || 0) +
          (Number(order.couponDiscount) || 0) +
          (Number(order.adminDiscount) || 0) +
          (Number(order.offerDiscount) || 0) +
          (Number(order.referralDiscount) || 0);
        for (const item of order.products ?? []) itemsBought += Number(item.quantity) || 0;
      }
    }

    const sortedAsc = [...orders].reverse() as any[];
    const firstOrderAt = sortedAsc[0]?.createdAt ?? null;
    const lastOrderAt = orders[0]?.createdAt ?? null;
    const gaps: number[] = [];
    for (let i = 1; i < sortedAsc.length; i++) {
      gaps.push(
        (new Date(sortedAsc[i].createdAt).getTime() -
          new Date(sortedAsc[i - 1].createdAt).getTime()) /
          DAY,
      );
    }
    const finished = deliveredCount + lostCount;

    const stats = {
      totalOrders: orders.length,
      deliveredOrders: deliveredCount,
      lifetimeValue: round(deliveredAmount),
      openOrders: openCount,
      openAmount: round(openAmount),
      lostOrders: lostCount,
      averageOrderValue: deliveredCount ? round(deliveredAmount / deliveredCount) : 0,
      successRate: finished ? Math.round((deliveredCount / finished) * 100) : null,
      itemsBought,
      totalDiscount: round(totalDiscount),
      firstOrderAt,
      lastOrderAt,
      daysSinceLastOrder: lastOrderAt
        ? Math.floor((Date.now() - new Date(lastOrderAt).getTime()) / DAY)
        : null,
      averageDaysBetweenOrders: gaps.length
        ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length)
        : null,
    };

    const statusBreakdown = [...statusMap.values()]
      .map((s) => ({ ...s, amount: round(s.amount) }))
      .sort((a, b) => b.count - a.count);

    /* ---------------- purchased products, brands, categories (sales only) */
    const productMap = new Map<string, any>();
    const brandMap = new Map<string, { name: string; quantity: number; amount: number }>();
    const categoryMap = new Map<string, { name: string; quantity: number; amount: number }>();

    for (const order of orders as any[]) {
      if (LOST_STATUSES.has(order.orderStatus)) continue;
      for (const item of order.products ?? []) {
        const qty = Number(item.quantity) || 0;
        const unit = Number(item.discountPrice) || Number(item.price) || 0;
        const spent = unit * qty;
        const key = String(item.productId || item.name);
        const p = productMap.get(key) ?? {
          productId: item.productId,
          name: item.name,
          image: item.image,
          brand: item.brand,
          category: item.category,
          variantLabel: item.variantLabel,
          quantity: 0,
          orders: 0,
          amount: 0,
          lastOrderedAt: order.createdAt,
          lastOrderId: order.orderId,
          delivered: 0,
        };
        p.quantity += qty;
        p.orders += 1;
        p.amount += spent;
        if (order.orderStatus === DELIVERED) p.delivered += qty;
        if (new Date(order.createdAt) > new Date(p.lastOrderedAt)) {
          p.lastOrderedAt = order.createdAt;
          p.lastOrderId = order.orderId;
        }
        productMap.set(key, p);

        for (const [map, name] of [
          [brandMap, item.brand],
          [categoryMap, item.category],
        ] as const) {
          if (!name) continue;
          const e = map.get(name) ?? { name, quantity: 0, amount: 0 };
          e.quantity += qty;
          e.amount += spent;
          map.set(name, e);
        }
      }
    }

    const products = [...productMap.values()]
      .map((p) => ({ ...p, amount: round(p.amount) }))
      .sort((a, b) => b.quantity - a.quantity || b.amount - a.amount);
    const byAmount = (a: any, b: any) => b.amount - a.amount;
    const brands = [...brandMap.values()].map((b) => ({ ...b, amount: round(b.amount) })).sort(byAmount);
    const categories = [...categoryMap.values()]
      .map((c) => ({ ...c, amount: round(c.amount) }))
      .sort(byAmount);

    /* ---------------- addresses and phones they have used */
    const addressMap = new Map<string, any>();
    const phoneMap = new Map<string, { phone: string; count: number }>();
    for (const order of orders as any[]) {
      const address = String(order.deliveryAddress ?? "").trim();
      if (address) {
        const key = `${address.toLowerCase()}|${order.district ?? ""}`;
        const a = addressMap.get(key) ?? {
          address,
          district: order.district ?? "",
          division: order.division ?? "",
          count: 0,
          lastUsedAt: order.createdAt,
        };
        a.count += 1;
        if (new Date(order.createdAt) > new Date(a.lastUsedAt)) a.lastUsedAt = order.createdAt;
        addressMap.set(key, a);
      }
      const ph = String(order.phoneNumber ?? "").trim();
      if (ph) {
        const e = phoneMap.get(ph) ?? { phone: ph, count: 0 };
        e.count += 1;
        phoneMap.set(ph, e);
      }
    }
    const addresses = [...addressMap.values()].sort((a, b) => b.count - a.count);
    const phones = [...phoneMap.values()].sort((a, b) => b.count - a.count);

    /* ---------------- orders for the table */
    const orderRows = (orders as any[]).map((order) => ({
      orderId: order.orderId,
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
      orderStatus: order.orderStatus,
      paymentMethod: order.paymentMethod,
      name: order.name,
      phoneNumber: order.phoneNumber,
      deliveryAddress: order.deliveryAddress,
      district: order.district,
      division: order.division,
      productPrice: order.productPrice,
      deliveryCharge: order.deliveryCharge,
      totalAmount: order.totalAmount,
      paidAmount: order.paidAmount,
      dueAmount: order.dueAmount,
      discount:
        (Number(order.discount) || 0) +
        (Number(order.couponDiscount) || 0) +
        (Number(order.adminDiscount) || 0) +
        (Number(order.offerDiscount) || 0) +
        (Number(order.referralDiscount) || 0),
      pointsRedeemed: order.pointsRedeemed ?? 0,
      offerLabel: order.offerLabel ?? "",
      courierTracking: order.courierTracking ?? "",
      isPreOrder: Boolean(order.isPreOrder),
      orderType: order.orderType ?? "",
      items: (order.products ?? []).map((item: any) => ({
        productId: item.productId,
        name: item.name,
        image: item.image,
        variantLabel: item.variantLabel,
        brand: item.brand,
        quantity: item.quantity,
        price: item.price,
        discountPrice: item.discountPrice,
      })),
    }));

    /* ---------------- activity timeline */
    type Event = { type: string; at: Date; title: string; detail?: string; ref?: string };
    const timeline: Event[] = [];
    if (user.createdAt) {
      timeline.push({
        type: "account",
        at: user.createdAt,
        title: "Account created",
        detail: user.signUpMethod && user.signUpMethod !== "none" ? `via ${user.signUpMethod}` : user.signUpBy ? `by ${user.signUpBy}` : "",
      });
    }
    if (user.referralUsedAt) {
      timeline.push({
        type: "referral",
        at: user.referralUsedAt,
        title: "Used a referral code",
        detail: user.referralCodeUsed || "",
      });
    }
    for (const order of orders as any[]) {
      timeline.push({
        type: "order",
        at: order.createdAt,
        title: `Placed order ${order.orderId}`,
        detail: `৳${round(order.totalAmount)} · ${(order.products ?? []).length} item${(order.products ?? []).length === 1 ? "" : "s"} · ${order.orderStatus}`,
        ref: order.orderId,
      });
    }
    for (const review of reviews as any[]) {
      timeline.push({
        type: "review",
        at: review.createdAt,
        title: `Reviewed ${review.productId?.name ?? "a product"}`,
        detail: `${review.rating}★${review.isApproved ? "" : " · awaiting approval"}`,
      });
    }
    for (const inc of incomplete as any[]) {
      timeline.push({
        type: "incomplete",
        at: inc.createdAt,
        title: "Left checkout without ordering",
        detail: `${(inc.products ?? []).length} item${(inc.products ?? []).length === 1 ? "" : "s"}${inc.status ? ` · ${inc.status}` : ""}`,
      });
    }
    timeline.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());

    const productLite = (p: any) =>
      p
        ? {
            _id: p._id,
            name: p.name,
            slug: p.slug,
            image: p.mainImageUrl,
            price: p.price,
            discountPrice: p.discountPrice,
            isAvailable: p.isAvailable,
          }
        : null;

    res.status(200).json({
      status: true,
      message: "Customer profile retrieved successfully",
      result: {
        user: { ...user, referredCount },
        stats,
        statusBreakdown,
        orders: orderRows,
        products,
        brands,
        categories,
        addresses,
        phones,
        activity: {
          reviews: (reviews as any[]).map((r) => ({
            _id: r._id,
            rating: r.rating,
            message: r.reviewMessage,
            image: r.reviewImage ?? "",
            isApproved: r.isApproved,
            createdAt: r.createdAt,
            product: productLite(r.productId),
          })),
          wishlist: (wishlist as any[])
            .filter((w) => w.productId)
            .map((w) => ({ addedAt: w.createdAt, product: productLite(w.productId) })),
          cart: (cart as any[])
            .filter((c) => c.productId)
            .map((c) => ({
              quantity: c.quantity,
              updatedAt: c.updatedAt,
              product: productLite(c.productId),
            })),
          bongobotikaChats: chatSessions,
          incompleteCheckouts: (incomplete as any[]).length,
        },
        timeline: timeline.slice(0, 100),
        messenger: await messengerOf(orders as any[]),
      },
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ status: false, message: "Failed to get customer profile", error: error.message });
  }
};
