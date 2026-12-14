import { RequestHandler } from "express";
import History from "../AdminModels/HistoryLogsModel";
import mongoose from "mongoose";

export const adminGetAllHistory: RequestHandler = async (req, res) => {
  const { size = 20, page = 1, userId, title, date } = req.query;
  const query: any = {};
  const skip = (Number(page) - 1) * Number(size);
  if (title && typeof title === "string") {
    query.title = { $regex: title, $options: "i" };
  }
  // userId filter (exact ObjectId match)
  if (
    userId &&
    typeof userId === "string" &&
    mongoose.Types.ObjectId.isValid(userId)
  ) {
    query.userDetails = new mongoose.Types.ObjectId(userId);
  }

  // createdAt date filter (assumes date is in 'YYYY-MM-DD' format)
  if (date && typeof date === "string") {
    const start = new Date(date);
    const end = new Date(date);
    end.setUTCHours(23, 59, 59, 999);

    query.createdAt = { $gte: start, $lte: end };
  }
  try {
    const totalCount = await History.countDocuments(query);
    const histories = await History.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(Number(size))
      .populate({
        path: "userDetails",
        select: "name mobileNumber email role",
      });

    res.status(201).json({
      message: "History retrieved successfully",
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
