import { RequestHandler } from "express";
import Payment from "../Models/PaymentModel";

export const getAdminOrderPaymentsList: RequestHandler = async (req, res) => {
  const { page, size, orderId, phoneNumber, status, txnId } = req.query;
  const query: any = {};
  const skip = (Number(page) - 1) * Number(size);
  if (orderId && typeof orderId === "string") {
    query.orderId = { $regex: orderId, $options: "i" };
  }
  if (phoneNumber && typeof phoneNumber === "string") {
    query.mobileNumber = phoneNumber;
  }
  if (status && typeof status === "string") {
    query.status = status;
  }
  if (txnId && typeof txnId === "string") {
    query.transactionId = txnId;
  }

  const totalCount = await Payment.countDocuments(query);

  try {
    const paymentItems = await Payment.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(Number(size))
      .populate({
        path: "orderId", // This matches your schema
        select:
          "orderId name totalAmount dueAmount paidAmount phoneNumber orderStatus", // Fields from Order model
      });

    return res.status(200).json({
      message: "Payment list retrieved successfully",
      results: paymentItems,
      success: true,
      totalCount,
      totalPage: Math.ceil(totalCount / Number(size)) || 1,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Internal server error" });
  }
};
