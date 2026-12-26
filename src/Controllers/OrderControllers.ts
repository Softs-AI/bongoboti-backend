import { DELIVERY_CHARGES } from "../Utils/deliveryCharges";
import { labelsFor } from "../Utils/productAttributes";
import { RequestHandler } from "express";
import { Types } from "mongoose";
import Coupon from "../AdminModels/CouponModel";
import CouponOrder from "../Models/CouponOrderModel";
import Order from "../Models/OrderModel";
import Product, { SingleProductType } from "../Models/ProductsModel";
import Users from "../Models/UserModels";
import { AddNewHistory } from "../Utils/HistoryUtils";
import { normaliseBdPhone } from "../Utils/phoneNumber";
import {
  addPoints,
  claimReferralUse,
  deductPointsStrict,
  findLifetimeReferrer,
  normaliseReferralCode,
  percentOf,
  REFERRAL_DISCOUNT_PERCENT,
  REFERRER_REWARD_PERCENT,
  SELF_PURCHASE_REWARD_PERCENT,
  releaseReferralUse,
  resolveReferrer,
  resolveRedeemPoints,
  getMinRedeemPoints,
  WalletError,
} from "../Utils/ReferralWallet";
import {
  computeOfferTotals,
  getActiveOffers,
  NO_ACTIVE_OFFERS,
} from "../Utils/offerUtils";
// import { orderQueue } from "../workers/orderQueue";
import { processOrderBackground } from "../workers/orderWorker";
import {
  GetOrderSerial,
  IncreaseOrderSerialManually,
  resetOrderSerial,
} from "./SettingsController";

const UNSUCCESS_ORDER_SOURCES = [
  "unsuccess cart",
  "unsuccess wishlist",
  "unsuccess checkout",
];

const generateSigDigitNumber =(startingNumber: number) => {
  let number = startingNumber.toString();
  while (number.length < 6) {
    number = "0" + number;
  }
  return number;
};

// check and update how order is created without product
export const createNewOrderUnified: RequestHandler = async (req, res) => {
  const {
    tokenPayload,
    name,
    email,
    phoneNumber,
    division,
    district,
    deliveryAddress,
    signUpMethod,
    signUpBy,
    zipCode,
    paidAmount,
    adminDiscount,
    userIpAddress,
    couponDiscount,
    sessionId,
  } = req.body;

  const initialOrderNo = await GetOrderSerial();
  // Email is optional at checkout. Anything typed there is untrusted: kept only
  // when it is a well-formed address, trimmed and lowercased as Meta expects.
  const trimmedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)
    ? trimmedEmail
    : "";
  // Determine user
  let user: any = null;
  // Wallet effects applied so far, so a failure before the order exists can
  // hand them back (see the catch below).
  let claimedReferralFor: { buyerId: any; referrerId: any } | null = null;
  let redeemedPointsSoFar = 0;
  let orderSaved = false;

  try {
    let isFound = true;
    let orderId = ``;
    while (isFound) {
      orderId = `BB-${generateSigDigitNumber(initialOrderNo)}`;
      const dbOrderNoDoc = await Order.findOne({ orderId });
      if (!dbOrderNoDoc) {
        isFound = false;
      } else {
        const totalOrderCount = await Order.countDocuments();
        orderId = `BB-${generateSigDigitNumber(totalOrderCount + 1)}`;
        await IncreaseOrderSerialManually(totalOrderCount);
        isFound = false;
      }
    }


    // Admin turning a customer's leftover cart/wishlist/checkout into an
    // order: many of these customers have no phone saved, so match them by id.
    const unsuccessCustomerId =
      UNSUCCESS_ORDER_SOURCES.includes(req.body?.createdFrom) &&
      Types.ObjectId.isValid(req.body?.customerId)
        ? req.body.customerId
        : null;

    if (unsuccessCustomerId) {
      user = await Users.findOne({ _id: unsuccessCustomerId });
    }

    if (user) {
      // Already matched by customer id.
    } else if (tokenPayload?._id) {
      user = await Users.findOne({ _id: tokenPayload._id });

      if (user?.isSuspended || user?.isIpSuspended) {
        // return res.status(400).json({ message: "You are suspended" });
        console.log("suspended");
      }
    } else {
      /*  const suspendedUser = await Users.findOne({
        suspendedIpAddress: userIpAddress,
      }); */
      user = await Users.findOne({ mobileNumber: phoneNumber });

      /* if (
        user?.isSuspended ||
        user?.isIpSuspended ||
        (userIpAddress?.length && suspendedUser?.suspendedIpAddress?.length)
      ) {
        await AddNewHistory({
          userId: user?._id,
          title: "Error On Order Creation",
          descriptions: JSON.stringify({
            name,
            phoneNumber,
            deliveryAddress,
            userIpAddress,
            products: req.body.products,
            message: "Failed to create new order",
            error: "Suspended user tried to order",
          }),
        });
        return res.status(400).json({ message: "You are suspended" });
      } */

      if (!user) {
        const newUser = new Users({
          name,
          mobileNumber: phoneNumber,
          email: validEmail,
          userName: phoneNumber,
          deliveryAddress,
          district,
          division,
          signUpMethod,
          signUpBy,
          zipCode,
          userIpAddress: userIpAddress ?? "not-found",
        });
        user = await newUser.save();
      }
    }

    const userId = user?._id;

    // Email is also a sign-in identity (Google login matches on it), so it is
    // never written onto an existing account because a guest typed it beside
    // that account's phone number. Only the logged-in owner fills a blank one,
    // and only with an address no other account already uses.
    const isOwnLoggedInOrderForEmail =
      tokenPayload?._id && user && String(tokenPayload._id) === String(user._id);
    if (validEmail && isOwnLoggedInOrderForEmail && !user.email) {
      const emailTaken = await Users.exists({ email: validEmail });
      if (!emailTaken) {
        await Users.updateOne({ _id: user._id }, { $set: { email: validEmail } });
        user.email = validEmail;
      }
    }

    // Referral code / points are validated before anything is written.
    const referralCode = normaliseReferralCode(req.body?.referralCode);
    // `referrer`: the code used on this (first) order → discount + reward.
    // `lifetimeReferrer`: the customer was referred before → reward only.
    let referrer: any = null;
    let lifetimeReferrer: any = null;
    if (referralCode) {
      if (Number(couponDiscount) > 0 || req.body?.coupon?.couponDetails) {
        throw new WalletError("A referral code can't be combined with a coupon");
      }
      referrer = await resolveReferrer(referralCode, user);
    } else {
      lifetimeReferrer = await findLifetimeReferrer(user);
    }
    const rewardReferrer = referrer ?? lifetimeReferrer;
    const requestedRedeem = Math.floor(Number(req.body?.redeemPoints) || 0);
    if (requestedRedeem > 0) {
      // Points belong to the logged-in owner; a phone number alone must never
      // unlock someone else's wallet.
      const isOwnLoggedInOrder =
        tokenPayload?._id && String(tokenPayload._id) === String(userId);
      if (!isOwnLoggedInOrder) {
        throw new WalletError("Please log in to redeem your points");
      }
    }

    const baseDeliveryCharge =
      req.body?.delivery === "free"
        ? 0
        : req.body?.delivery === "inside dhaka"
          ? DELIVERY_CHARGES.insideDhaka
          : DELIVERY_CHARGES.outsideDhaka;
    const products: any[] = [];
    let productPrice = 0;
    let discount = 0;

    const requestedProducts = req.body.products || [];
    const stockUpdates: { _id: any; quantity: number }[] = [];

    // Extract product IDs (assuming they may be either `id` or `_id`)
    const productIdList = requestedProducts.map((p: any) => p.productId);

    // Fetch all products in one query by `_id`
    const dbProducts = await Product.find({
      _id: { $in: productIdList },
    });

    // Convert array to a Map for faster lookup
    const productMap = new Map(
      dbProducts.map((product: SingleProductType) => [
        product._id.toString(),
        product,
      ]),
    );

    const labels = await labelsFor(dbProducts);

    // Loop through requested products
    for (const product of requestedProducts) {
      const singleProduct: any = productMap.get(product.productId);

      if (!singleProduct) continue; // Skip if not found

      productPrice += singleProduct.price * product.quantity;
      discount +=
        (singleProduct.price - singleProduct.discountPrice) * product.quantity;

      products.push({
        productId: singleProduct.id,
        name: singleProduct.name,
        variantLabel: labels.get(String(singleProduct._id)) ?? "",
        brand: singleProduct.brand,
        price: singleProduct.price,
        discountPrice: singleProduct.discountPrice,
        buyingPrice: singleProduct.buyingPrice,
        category: singleProduct.productCategory,
        quantity: product.quantity,
        image: singleProduct.mainImageUrl,
        posProductId: singleProduct.posProductId,
        isPreOrder: Boolean(singleProduct.isPreOrder),
      });

      // Applied after the wallet checks below, so a rejected referral/points
      // request never leaves stock decremented.
      stockUpdates.push({
        _id: singleProduct._id,
        quantity: Number(product.quantity),
      });
    }

    // Storefront checkouts opt in to the running offers; admin and landing
    // page orders keep the prices their own forms show.
    const offerTotals = computeOfferTotals(
      products,
      req.body?.applyOffers ? await getActiveOffers() : NO_ACTIVE_OFFERS,
      baseDeliveryCharge,
    );
    const deliveryCharge = offerTotals.deliveryCharge;

    // Referral and points are worked out from server prices only. The base is
    // the goods total after product and offer discounts (delivery excluded).
    const referralBase = Math.max(
      0,
      productPrice - discount - offerTotals.offerDiscount,
    );
    const referralDiscount = referrer
      ? percentOf(referralBase, REFERRAL_DISCOUNT_PERCENT)
      : 0;
    // The referrer earns on every order of a referred customer, for life.
    const referralRewardPoints = rewardReferrer
      ? percentOf(referralBase, REFERRER_REWARD_PERCENT)
      : 0;
    // 1% of the cart value for the buyer themselves (1000 tk -> 10 points).
    const purchaseRewardPoints = percentOf(
      referralBase,
      SELF_PURCHASE_REWARD_PERCENT,
    );
    const pointsToRedeem = resolveRedeemPoints(
      Number(user?.walletPoints ?? 0),
      requestedRedeem,
      referralBase -
        referralDiscount -
        Number(adminDiscount ?? 0) -
        Number(couponDiscount ?? 0),
      requestedRedeem > 0 ? await getMinRedeemPoints() : 0,
    );
    if (requestedRedeem > 0 && pointsToRedeem <= 0) {
      throw new WalletError("These points can't be applied to this order");
    }

    if (referrer) {
      const claimed = await claimReferralUse(
        userId,
        referrer._id,
        referralCode,
      );
      if (!claimed) {
        throw new WalletError("You have already used a referral code");
      }
      claimedReferralFor = { buyerId: userId, referrerId: referrer._id };
    }
    if (pointsToRedeem > 0) {
      const left = await deductPointsStrict(userId, pointsToRedeem, {
        type: "REDEEM",
        orderId,
        note: `Redeemed on order ${orderId}`,
      });
      if (left === null) {
        throw new WalletError("You don't have enough points");
      }
      redeemedPointsSoFar = pointsToRedeem;
    }

    for (const update of stockUpdates) {
      await Product.findOneAndUpdate(
        { _id: update._id },
        {
          $inc: {
            availableQuantity: -update.quantity,
            totalSold: update.quantity,
          },
        },
      );
    }

    const totalPriceAmount =
      productPrice +
      deliveryCharge -
      discount -
      offerTotals.offerDiscount -
      Number(adminDiscount ?? 0) -
      Number(couponDiscount ?? 0) -
      referralDiscount -
      pointsToRedeem;

    const newOrderData = {
      isPreOrder: products.some((item) => item.isPreOrder),
      productPrice,
      discount,
      couponDiscount: couponDiscount ?? 0,
      paidAmount: paidAmount ?? 0,
      orderId,
      userId,
      ...req.body,
      // The cleaned address, or — for the logged-in owner only — their account's.
      // A guest order never echoes back an email stored on a phone-matched account.
      email:
        validEmail ||
        (isOwnLoggedInOrderForEmail ? (user?.email ?? "") : ""),
      // Money fields are computed here, never taken from the request body.
      totalAmount: totalPriceAmount,
      dueAmount: totalPriceAmount - Number(paidAmount ?? 0),
      deliveryCharge,
      offerDiscount: offerTotals.offerDiscount,
      flatOfferDiscount: offerTotals.flatOfferDiscount,
      cartOfferDiscount: offerTotals.cartOfferDiscount,
      isFreeDeliveryOffer: offerTotals.isFreeDelivery,
      offerLabel: offerTotals.offerLabel,
      // Orders placed with a referral code are attributed to the referral.
      ...(referrer ? { customerSource: "reference" } : {}),
      referralCode: referrer
        ? referralCode
        : lifetimeReferrer
          ? (user?.referralCodeUsed ?? "")
          : "",
      referralType: referrer ? "FIRST" : lifetimeReferrer ? "LIFETIME" : "",
      referralDiscount,
      referrerId: rewardReferrer?._id ?? null,
      referralRewardPoints,
      purchaseRewardPoints,
      pointsRedeemed: pointsToRedeem,
      walletReversed: false,
      // Earned points are paid when the order is delivered
      // (syncOrderWalletWithStatus), not now.
      walletCreditStatus: "pending",
      products,
      coupon: null,
    };

    const newOrder = await new Order(newOrderData).save();
    orderSaved = true;

    // Handle coupon (if any)
    let newCouponOrder: any = null;
    if (req.body.coupon?.couponDetails) {
      const couponDetails = await Coupon.findOne({
        _id: req.body.coupon.couponDetails,
      });

      const generatedProfit =
        couponDetails?.companyDiscountTypeForCollaborator === "FIXED"
          ? couponDetails?.companyDiscountForCollaborator
          : (
              ((productPrice - discount) *
                Number(couponDetails?.companyDiscountForCollaborator)) /
              100
            ).toFixed(2);

      const couponData = {
        couponDetails: req.body.coupon.couponDetails,
        couponCreatorDetails: couponDetails.userDetails,
        discount: couponDiscount ?? 0,
        userDetails: userId,
        orderDetails: newOrder._id,
        totalOrderAmount: totalPriceAmount,
        totalProductPrice: productPrice - discount,
        generatedProfitOnAffiliate: generatedProfit,
      };

      newCouponOrder = await new CouponOrder(couponData).save();
      await Order.findOneAndUpdate({ orderId }, { coupon: newCouponOrder._id });
    }

    /* await orderQueue.add(
      "process-order",
      {
        mongoOrderId: newOrder._id,
        couponOrderId: newCouponOrder?._id,
        userId,
        sessionId,
        phoneNumber,
        productIdList,
      },
      {
        jobId: String(newOrder._id),
        removeOnComplete: true,
        removeOnFail: false,
        attempts: 3,
        backoff: {
          type: "exponential",
          delay: 5000,
        },
      },
    ); */

    await processOrderBackground({
      mongoOrderId: newOrder._id,
      couponOrderId: newCouponOrder?._id,
      userId,
      sessionId,
      phoneNumber,
      productIdList,
      createdFrom: req?.body?.createdFrom,
      userDetails: user,
      productPrice,
      deliveryCharge,
      discount,
      orderId,
      newOrderData,
      reqBody: req.body,
      products,
    });

    res.status(200).json({
      message: "Order created successfully",
      result: newOrderData,
      status: true,
    });
  } catch (error: any) {
    // Nothing was ordered, so hand back whatever the wallet already gave up.
    if (!orderSaved) {
      try {
        if (claimedReferralFor) {
          await releaseReferralUse(
            claimedReferralFor.buyerId,
            claimedReferralFor.referrerId,
          );
        }
        if (redeemedPointsSoFar > 0) {
          await addPoints(user?._id, redeemedPointsSoFar, {
            type: "REDEEM_REFUND",
            note: "Points returned: the order could not be placed",
          });
        }
      } catch (rollbackError) {
        console.error("Wallet rollback failed:", rollbackError);
      }
    }
    if (error instanceof WalletError) {
      await resetOrderSerial(initialOrderNo);
      return res.status(400).json({ message: error.message, status: false });
    }
    await AddNewHistory({
      userId: user?._id,
      title: "Error On Order Creation",
      descriptions: JSON.stringify({
        name,
        phoneNumber,
        deliveryAddress,
        userIpAddress,
        products: req.body.products,
        message: "Failed to create new order",
        error: error?.message,
      }),
    });
    await resetOrderSerial(initialOrderNo);
    res
      .status(500)
      .json({ message: "Failed to create order", error: error.message });
  }
};

export const getOrderListByUserId: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;
  const userId = tokenPayload?._id;

  try {
    const orderItems = await Order.find({
      userId,
    });

    return res.status(200).json({
      message: "Order list retrieved successfully",
      results: orderItems,
      success: true,
    });
  } catch (error) {
    return res.status(500).json({ message: "Internal server error" });
  }
};

export const getSingleOrderDetailsById: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;
  const { orderId } = req.params;
  const userId = tokenPayload?._id;
  try {
    const orderDetails = await Order.findOne({ orderId });

    return res.status(200).json({
      message: "Order details retrieved successfully",
      result: orderDetails,
      status: true,
    });
  } catch (error) {
    return res.status(500).json({ message: "Internal server error" });
  }
};

/**
 * Order tracking is open to anyone, and an order carries a name, an address and
 * a phone number. So it is shown only to someone who knows both its full number
 * and the phone it was placed with. A wrong phone answers exactly like an
 * unknown order, so the reply never confirms that an order number exists.
 */
export const getSingleOrderDetailsToTrack: RequestHandler = async (
  req,
  res,
) => {
  // Anything but plain text (?phone[$ne]=) is a query operator, not a number.
  const orderId =
    typeof req.query.orderId === "string"
      ? req.query.orderId.trim().toUpperCase()
      : "";
  const phone = normaliseBdPhone(req.query.phone);

  if (!orderId || !phone) {
    return res.status(400).json({
      message: "Please provide both the order ID and the phone number",
      status: false,
    });
  }

  try {
    const order = await Order.findOne({ orderId });
    const orderDetails =
      order && normaliseBdPhone(order.phoneNumber) === phone ? order : null;

    return res.status(200).json({
      message: "Order details retrieved successfully for track",
      result: orderDetails,
      status: true,
    });
  } catch (error) {
    return res.status(500).json({ message: "Internal server error" });
  }
};
