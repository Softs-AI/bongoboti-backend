import { RequestHandler } from "express";
import AdvancePayment from "../Models/AdvancePaymentModel";
import Order from "../Models/OrderModel";
import { recordAdvancePaymentInRetailPilot } from "../Utils/retailPilotPayments";

/**
 * Admin review of customer-submitted advance payments.
 *
 * Confirming one is not just a status flip: it is the moment the business
 * accepts that money arrived, so it moves the order's `paidAmount` and
 * `dueAmount` too. That has to survive an admin changing their mind, so the
 * ledger effect is applied as a *transition* — credited when a row enters
 * `confirmed`, debited when it leaves. Confirming twice, or rejecting a row
 * that was never confirmed, changes nothing.
 *
 * Confirming also records the payment in Retail Pilot against the order's
 * draft order. That is best effort: a POS failure never undoes the confirm,
 * it is saved on the row (posSyncStatus/posSyncMessage) and can be retried.
 */

/**
 * Sends a confirmed payment to Retail Pilot unless it is already there,
 * and saves the outcome on the row.
 */
const syncAdvancePaymentToPos = async (advancePayment: any, order: any) => {
  if (advancePayment.posPaymentId) {
    return {
      status: "synced",
      message: "Already recorded in Retail Pilot",
    };
  }
  const result = await recordAdvancePaymentInRetailPilot({
    draftOrderId: order?.posDraftOrderId,
    orderId: advancePayment.orderId,
    amount: advancePayment.amount,
    paymentMethod: advancePayment.paymentMethod,
    accountNumber: advancePayment.accountNumber,
    transactionId: advancePayment.transactionId,
  });
  advancePayment.posSyncStatus = result.status;
  advancePayment.posSyncMessage = result.message;
  if (result.status === "synced") {
    advancePayment.posPaymentId = result.paymentId;
    advancePayment.posSyncedAt = new Date();
  }
  await advancePayment.save();
  return { status: result.status, message: result.message };
};

const REVIEWABLE_STATUSES = ["confirmed", "rejected", "pending"] as const;
type ReviewableStatus = (typeof REVIEWABLE_STATUSES)[number];

export const getAdvancePaymentsForAdmin: RequestHandler = async (req, res) => {
  try {
    const {
      page = 1,
      size = 20,
      status,
      orderId,
      phoneNumber,
      transactionId,
      paymentMethod,
    } = req.query;

    const skip = (Number(page) - 1) * Number(size);
    const query: any = {};

    if (status && typeof status === "string") {
      query.status = status;
    }
    if (orderId && typeof orderId === "string") {
      query.orderId = { $regex: orderId.trim(), $options: "i" };
    }
    if (phoneNumber && typeof phoneNumber === "string") {
      const digits = phoneNumber.replace(/\D/g, "");
      if (digits) {
        // Matches either the number the order was placed with or the account
        // the money came from — an admin searching a number means "this person"
        // and does not know or care which field it landed in.
        query.$or = [
          { customerPhone: { $regex: digits, $options: "i" } },
          { accountNumber: { $regex: digits, $options: "i" } },
        ];
      }
    }
    if (transactionId && typeof transactionId === "string") {
      query.transactionId = {
        $regex: transactionId.trim(),
        $options: "i",
      };
    }
    if (paymentMethod && typeof paymentMethod === "string") {
      query.paymentMethod = paymentMethod.toLowerCase();
    }

    const totalCount = await AdvancePayment.countDocuments(query);

    const results = await AdvancePayment.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(Number(size))
      .populate({
        path: "order",
        select:
          "orderId name phoneNumber totalAmount paidAmount dueAmount orderStatus paymentMethod",
      });

    // The counts the review queue is actually worked from, so the page can show
    // "12 pending" without a second round trip.
    const statusCounts = await AdvancePayment.aggregate([
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]);

    const counts = statusCounts.reduce(
      (acc: Record<string, number>, row: any) => {
        acc[row._id] = row.count;
        return acc;
      },
      { pending: 0, confirmed: 0, rejected: 0 },
    );

    return res.status(200).json({
      success: true,
      message: "Advance payments retrieved successfully",
      results,
      totalCount,
      totalPage: Math.ceil(totalCount / Number(size)) || 1,
      counts,
    });
  } catch (error: any) {
    console.error("getAdvancePaymentsForAdmin failed", error);
    return res.status(500).json({
      success: false,
      message: "Failed to retrieve advance payments",
    });
  }
};

export const reviewAdvancePayment: RequestHandler = async (req, res) => {
  try {
    const { paymentId } = req.params;
    const { status, reviewNote, user } = req.body ?? {};

    if (
      typeof status !== "string" ||
      !REVIEWABLE_STATUSES.includes(status as ReviewableStatus)
    ) {
      return res.status(400).json({
        success: false,
        message: "Status must be confirmed, rejected or pending",
      });
    }

    const advancePayment = await AdvancePayment.findById(paymentId);
    if (!advancePayment) {
      return res
        .status(404)
        .json({ success: false, message: "Payment submission not found" });
    }

    const previousStatus = advancePayment.status;

    advancePayment.status = status;
    advancePayment.reviewNote =
      typeof reviewNote === "string" ? reviewNote.trim() : "";
    advancePayment.reviewedBy = user?._id ?? null;
    advancePayment.reviewedByName = user?.name ?? "";
    advancePayment.reviewedAt = new Date();
    await advancePayment.save();

    // Credited on the way in, debited on the way out. Anything else (pending to
    // rejected, confirmed to confirmed) leaves the order's money untouched.
    const creditDelta =
      status === "confirmed" && previousStatus !== "confirmed"
        ? advancePayment.amount
        : previousStatus === "confirmed" && status !== "confirmed"
          ? -advancePayment.amount
          : 0;

    let updatedOrder = null;
    let posSync: { status: string; message: string } | null = null;

    if (creditDelta !== 0) {
      const order = await Order.findById(advancePayment.order);

      if (order) {
        const paidAmount = Math.max(
          0,
          Number(order.paidAmount ?? 0) + creditDelta,
        );

        order.paidAmount = paidAmount;
        order.dueAmount = Math.max(
          0,
          Number(order.totalAmount ?? 0) - paidAmount,
        );
        order.notes = [
          ...(order.notes ?? []),
          {
            name: user?.name ?? "admin",
            time: new Date(),
            message:
              creditDelta > 0
                ? `Advance payment confirmed: ${advancePayment.amount} via ${advancePayment.paymentMethod} (TrxID ${advancePayment.transactionId})`
                : `Advance payment reversed: ${advancePayment.amount} via ${advancePayment.paymentMethod} (TrxID ${advancePayment.transactionId})`,
          },
        ];

        await order.save();

        if (creditDelta > 0) {
          posSync = await syncAdvancePaymentToPos(advancePayment, order);
        } else if (advancePayment.posPaymentId) {
          // Retail Pilot's API has no way to remove a payment line.
          posSync = {
            status: "manual",
            message:
              "This payment is already recorded in Retail Pilot. Remove it there by hand.",
          };
        }

        updatedOrder = {
          _id: order._id,
          orderId: order.orderId,
          totalAmount: order.totalAmount,
          paidAmount: order.paidAmount,
          dueAmount: order.dueAmount,
        };
      }
    }

    return res.status(200).json({
      success: true,
      message: `Payment marked as ${status}`,
      result: advancePayment,
      order: updatedOrder,
      posSync,
    });
  } catch (error: any) {
    console.error("reviewAdvancePayment failed", error);
    return res.status(500).json({
      success: false,
      message: "Failed to update payment submission",
    });
  }
};

/** Retry sending a confirmed payment to Retail Pilot after a failure. */
export const retryAdvancePaymentPosSync: RequestHandler = async (req, res) => {
  try {
    const advancePayment = await AdvancePayment.findById(req.params.paymentId);
    if (!advancePayment) {
      return res
        .status(404)
        .json({ success: false, message: "Payment submission not found" });
    }
    if (advancePayment.status !== "confirmed") {
      return res.status(409).json({
        success: false,
        message: "Only confirmed payments are sent to Retail Pilot",
      });
    }
    const order = await Order.findById(advancePayment.order);
    const posSync = await syncAdvancePaymentToPos(advancePayment, order);
    return res.status(posSync.status === "synced" ? 200 : 502).json({
      success: posSync.status === "synced",
      message: posSync.message,
      result: advancePayment,
      posSync,
    });
  } catch (error: any) {
    console.error("retryAdvancePaymentPosSync failed", error);
    return res.status(500).json({
      success: false,
      message: "Failed to send payment to Retail Pilot",
    });
  }
};

export const deleteAdvancePayment: RequestHandler = async (req, res) => {
  try {
    const { paymentId } = req.params;

    const advancePayment = await AdvancePayment.findById(paymentId);
    if (!advancePayment) {
      return res
        .status(404)
        .json({ success: false, message: "Payment submission not found" });
    }

    // Deleting a confirmed row would leave its credit stranded on the order
    // with nothing left to explain it. Reject it first, which reverses the
    // money, then delete.
    if (advancePayment.status === "confirmed") {
      return res.status(409).json({
        success: false,
        message:
          "Reject this payment first so the order balance is corrected, then delete it",
      });
    }

    await advancePayment.deleteOne();

    return res
      .status(200)
      .json({ success: true, message: "Payment submission deleted" });
  } catch (error: any) {
    console.error("deleteAdvancePayment failed", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to delete payment submission" });
  }
};
