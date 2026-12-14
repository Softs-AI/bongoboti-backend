import { RequestHandler } from "express";
import AdvancePayment, {
  ADVANCE_PAYMENT_METHODS,
} from "../Models/AdvancePaymentModel";
import Order from "../Models/OrderModel";

/**
 * Customer-facing submission of a manual (advance) bKash/Nagad payment.
 *
 * Public on purpose: most orders here are placed without an account, so the
 * person who needs to report a transaction usually has no token to send. What
 * stands in for authentication is that they must know their own order id, and
 * that nothing they submit is believed — every row lands as `pending` and an
 * admin confirms it against the real statement.
 */

/** How many claims one order may carry before we stop accepting more. */
const MAX_SUBMISSIONS_PER_ORDER = 5;

/**
 * bKash and Nagad TrxIDs are short alphanumeric strings; a bank's NPSB
 * reference can also carry dashes or slashes. Loose on purpose — this is a
 * reference an admin reads off a statement by eye, not something we parse.
 */
const TRANSACTION_ID_PATTERN = /^[A-Za-z0-9/-]{4,40}$/;

/** A bank account number, for NPSB transfers. Lengths vary by bank. */
const BANK_ACCOUNT_PATTERN = /^[A-Za-z0-9-]{6,25}$/;

const badRequest = (res: any, message: string) =>
  res.status(400).json({ success: false, message });

/**
 * Bangladeshi mobile numbers reach us as `01712345678`, `8801712345678`,
 * `+8801712345678` or with dashes and spaces. Stored as the plain 11-digit
 * form so the admin can match it against a statement by eye.
 */
const normalizeMobileNumber = (value: string): string | null => {
  const digits = value.replace(/\D/g, "");
  // Strip the country code first, then restore the leading zero it replaced.
  // Doing only one of the two turns `+8801712345678` into `1712345678`, which
  // is a valid number wearing the wrong shape.
  const withoutCountryCode = digits.startsWith("880")
    ? digits.slice(3)
    : digits;
  const local = withoutCountryCode.startsWith("0")
    ? withoutCountryCode
    : `0${withoutCountryCode}`;

  return /^01[3-9]\d{8}$/.test(local) ? local : null;
};

export const submitAdvancePayment: RequestHandler = async (req, res) => {
  try {
    const { orderId, paymentMethod, accountNumber, transactionId, amount } =
      req.body ?? {};

    if (typeof orderId !== "string" || !orderId.trim()) {
      return badRequest(res, "Order ID is required");
    }

    if (
      typeof paymentMethod !== "string" ||
      !ADVANCE_PAYMENT_METHODS.includes(paymentMethod.toLowerCase() as any)
    ) {
      return badRequest(res, "Select a valid payment method");
    }

    if (typeof accountNumber !== "string" || !accountNumber.trim()) {
      return badRequest(res, "Your bKash/Nagad number is required");
    }

    // The account a payment came *from* is a mobile number for a wallet and a
    // bank account number for NPSB. Validating a bank account as a phone number
    // would reject every legitimate transfer.
    const method = paymentMethod.toLowerCase();
    let normalizedAccount: string;

    if (method === "bank") {
      const trimmedAccount = accountNumber.replace(/\s/g, "");
      if (!BANK_ACCOUNT_PATTERN.test(trimmedAccount)) {
        return badRequest(res, "Enter the bank account number you paid from");
      }
      normalizedAccount = trimmedAccount;
    } else {
      const normalizedMobile = normalizeMobileNumber(accountNumber);
      if (!normalizedMobile) {
        return badRequest(res, "Enter a valid 11 digit mobile number");
      }
      normalizedAccount = normalizedMobile;
    }

    if (
      typeof transactionId !== "string" ||
      !TRANSACTION_ID_PATTERN.test(transactionId.trim())
    ) {
      return badRequest(
        res,
        method === "bank"
          ? "Enter the transaction or reference number of your transfer"
          : "Enter a valid transaction ID (TrxID)",
      );
    }

    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount < 1) {
      return badRequest(res, "Enter the amount you sent");
    }

    const order = await Order.findOne({ orderId: orderId.trim() }).select(
      "_id orderId name phoneNumber userId totalAmount",
    );

    if (!order) {
      return res
        .status(404)
        .json({ success: false, message: "We could not find that order ID" });
    }

    // Nobody sends more than the order is worth. A number larger than the total
    // is a typo — an extra zero — far more often than it is a real transfer,
    // and letting it through would put a wrong credit on the order.
    if (numericAmount > order.totalAmount) {
      return badRequest(
        res,
        `Amount cannot be more than the order total (${order.totalAmount})`,
      );
    }

    const existingCount = await AdvancePayment.countDocuments({
      order: order._id,
    });

    if (existingCount >= MAX_SUBMISSIONS_PER_ORDER) {
      return res.status(429).json({
        success: false,
        message:
          "Too many payment submissions for this order. Please contact support.",
      });
    }

    const advancePayment = await AdvancePayment.create({
      order: order._id,
      orderId: order.orderId,
      userId: order.userId ?? null,
      paymentMethod: method,
      accountNumber: normalizedAccount,
      transactionId: transactionId.trim().toUpperCase(),
      amount: numericAmount,
      status: "pending",
      customerName: order.name ?? "",
      customerPhone: order.phoneNumber ?? "",
      submittedFromIp:
        (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() ||
        req.socket?.remoteAddress ||
        "",
    });

    return res.status(201).json({
      success: true,
      message:
        "Payment details submitted. We will confirm it after checking our account.",
      // Only what the customer already knows. The row carries their phone
      // number and IP, and none of that needs to travel back out.
      result: {
        _id: advancePayment._id,
        orderId: advancePayment.orderId,
        amount: advancePayment.amount,
        paymentMethod: advancePayment.paymentMethod,
        transactionId: advancePayment.transactionId,
        status: advancePayment.status,
        createdAt: advancePayment.createdAt,
      },
    });
  } catch (error: any) {
    // The unique index on transactionId. One TrxID is one real transfer, so a
    // second claim on it is either a double submit or somebody guessing.
    if (error?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "This transaction ID has already been submitted",
      });
    }

    console.error("submitAdvancePayment failed", error);
    return res.status(500).json({
      success: false,
      message: "Failed to submit payment details",
    });
  }
};
