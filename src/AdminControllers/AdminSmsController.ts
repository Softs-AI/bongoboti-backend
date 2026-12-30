import axios from "axios";
import { RequestHandler } from "express";
import SmsHistory from "../AdminModels/SmsModel";
import Users from "../Models/UserModels";
import {
  describeSmsFailure,
  SendMessageToSingleNumber,
} from "../Utils/SendMessage";
import { AddNewHistory } from "../Utils/HistoryUtils";
import { isBengaliText } from "../Utils/isBanglaText";
import { readSmsPatch, saveSmsSettings, smsSettings } from "../Utils/smsSettings";

export const adminGetSmsInfo: RequestHandler = async (req, res) => {
  try {
    const { balanceAccount } = await smsSettings();
    const balance = await axios.get(
      "https://smpp.revesms.com/sms/smsConfiguration/smsClientBalance.jsp",
      { params: { client: balanceAccount } },
    );

    res.status(201).json({
      message: "SMS Info retrieved successfully",
      result: { balance: balance?.data?.Balance ?? 0 },
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to get SMS Info", error: error.message });
  }
};

export const adminGetSmsSettings: RequestHandler = async (_req, res) => {
  try {
    return res.json({ success: true, ...(await smsSettings()) });
  } catch {
    return res.status(500).json({ success: false, message: "SMS settings could not be loaded." });
  }
};

export const adminUpdateSmsSettings: RequestHandler = async (req, res) => {
  try {
    const read = readSmsPatch(req.body, (await smsSettings()).source === "panel");
    if ("problem" in read) return res.status(400).json({ success: false, message: read.problem });
    await saveSmsSettings(read.patch, req.body.user._id);
    await AddNewHistory({
      userId: String(req.body.user._id),
      title: "SMS settings",
      descriptions: `Changed: ${Object.keys(read.patch).join(", ")}`,
    });
    return res.json({ success: true, ...(await smsSettings()) });
  } catch {
    return res.status(500).json({ success: false, message: "SMS settings could not be saved." });
  }
};

export const adminSendSingleMessage: RequestHandler = async (req, res) => {
  const { mobileNumber, name, message } = req.body;
  const { tokenPayload } = req.body;
  try {
    const messageData = {
      phoneNumber: mobileNumber,
      message: message,
      userId: tokenPayload?._id,
    };
    const failure = await describeSmsFailure(
      await SendMessageToSingleNumber(messageData),
    );
    if (failure) {
      return res.status(502).json({ message: failure, status: false });
    }

    res.status(201).json({
      message: "Message Sent successfully",
      result: "Message Sent successfully",
      status: true,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to Send message", error: error.message });
  }
};

export const adminSendCouponToLoyalCustomers: RequestHandler = async (
  req,
  res,
) => {
  const { couponCode, message, minOrderCount = 2 } = req.body;
  const { tokenPayload } = req.body;

  if (!couponCode || !message) {
    res
      .status(400)
      .json({ message: "couponCode and message are required", status: false });
    return;
  }

  try {
    const loyalUsers = await Users.find({
      totalOrderCount: { $gt: Number(minOrderCount) },
      mobileNumber: { $ne: "", $exists: true },
      isSuspended: { $ne: true },
      role: "user",
    }).select("_id name mobileNumber");

    if (loyalUsers.length === 0) {
      res.status(200).json({
        message: "No loyal customers found",
        status: true,
        sentCount: 0,
      });
      return;
    }

    let sentCount = 0;
    const errors: string[] = [];

    for (const user of loyalUsers) {
      try {
        const personalizedMessage = `Hi ${
          isBengaliText(user?.name?.split(" ")[0])
            ? "Sir/Maam"
            : user?.name?.split(" ")[0]
        },\n\nHope you're doing well.\n\nAs a valued customer, we’d love to offer you something special.\n\nShop now: https://bongoboti.com\nUse code: ${couponCode}\nEnjoy an instant 5% discount on your next purchase.\n\nHappy Shopping!`;

        const response = await SendMessageToSingleNumber({
          phoneNumber: user.mobileNumber,
          message: personalizedMessage,
          userId: tokenPayload?._id,
        });
        const failure = await describeSmsFailure(response);
        if (failure) throw new Error(failure);
        sentCount += 1;
      } catch (err: any) {
        errors.push(`${user.mobileNumber}: ${err.message}`);
      }
    }

    res.status(200).json({
      message: `Coupon SMS sent to ${sentCount} loyal customers`,
      status: true,
      sentCount,
      totalFound: loyalUsers.length,
      errors: errors.length > 0 ? errors : undefined,
    });
  } catch (error: any) {
    res.status(500).json({
      message: "Failed to send coupon SMS",
      error: error.message,
      status: false,
    });
  }
};

export const adminGetAllSmsHistory: RequestHandler = async (req, res) => {
  const { size = 20, page = 1 } = req.query;
  const skip = (Number(page) - 1) * Number(size);
  try {
    const totalCount = await SmsHistory.countDocuments();
    const histories = await SmsHistory.find()
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(Number(size))
      .populate({
        path: "userDetails",
        select: "name mobileNumber email role",
      });

    res.status(201).json({
      message: "SMS History retrieved successfully",
      results: histories,
      status: true,
      total: totalCount,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to get history", error: error.message });
  }
};

export const adminSendBulkMessage: RequestHandler = async (req, res) => {
  const { phoneNumbers, message, tokenPayload } = req.body;

  // Basic validation
  if (!Array.isArray(phoneNumbers) || phoneNumbers.length === 0) {
    return res.status(400).json({
      status: false,
      message: "phoneNumbers must be a non-empty array",
    });
  }

  if (!message) {
    return res.status(400).json({
      status: false,
      message: "Message is required",
    });
  }

  try {
    const results = await Promise.allSettled(
      phoneNumbers.map((phoneNumber: string) => {
        const messageData = {
          phoneNumber,
          message,
          userId: tokenPayload?._id,
          isPromotional: true, // Marking as promotional for user update
        };

        return SendMessageToSingleNumber(messageData);
      }),
    );

    // Separate success & failed
    const success = results.filter((r) => r.status === "fulfilled").length;
    const failed = results.filter((r) => r.status === "rejected");

    res.status(200).json({
      status: true,
      message: "Bulk SMS process completed",
      total: phoneNumbers.length,
      success,
      failed: failed.length,
      failedNumbers: failed.map((_, index) => phoneNumbers[index]), // simple mapping
    });
  } catch (error: any) {
    res.status(500).json({
      status: false,
      message: "Bulk SMS failed",
      error: error.message,
    });
  }
};
