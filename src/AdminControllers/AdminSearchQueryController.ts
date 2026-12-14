import { RequestHandler } from "express";
import SearchQuery from "../Models/SearchQueryModel";

/**
 * Builds the createdAt filter from ?from / ?to (ISO dates or yyyy-mm-dd).
 * When neither is given the whole history is used.
 */
const buildDateFilter = (from?: unknown, to?: unknown) => {
  const range: any = {};

  if (from && typeof from === "string") {
    const start = new Date(from);
    if (!isNaN(start.getTime())) {
      start.setHours(0, 0, 0, 0);
      range.$gte = start;
    }
  }
  if (to && typeof to === "string") {
    const end = new Date(to);
    if (!isNaN(end.getTime())) {
      end.setHours(23, 59, 59, 999);
      range.$lte = end;
    }
  }

  return Object.keys(range).length ? { createdAt: range } : {};
};

/**
 * Raw, newest-first log of what customers typed into search.
 * Filters: ?search=&from=&to=&hasResults=true|false&page=&size=
 */
export const adminGetSearchQueriesList: RequestHandler = async (req, res) => {
  try {
    const { search, from, to, hasResults, size = 30, page = 1 } = req.query;

    const query: any = { ...buildDateFilter(from, to) };

    if (search && typeof search === "string" && search.trim()) {
      query.normalizedQuery = {
        $regex: search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
        $options: "i",
      };
    }
    if (hasResults === "true") query.hasResults = true;
    if (hasResults === "false") query.hasResults = false;

    const limit = Math.min(Math.max(Number(size) || 30, 1), 200);
    const skip = (Math.max(Number(page) || 1, 1) - 1) * limit;

    const totalCount = await SearchQuery.countDocuments(query);
    const results = await SearchQuery.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate("userId", "name mobileNumber")
      .lean();

    return res.status(200).json({
      success: true,
      message: "Search queries retrieved successfully",
      results,
      totalCount,
      totalPage: Math.ceil(totalCount / limit) || 1,
    });
  } catch (error: any) {
    return res.status(500).json({
      success: false,
      message: "Failed to get search queries",
      error: error?.message,
    });
  }
};

/**
 * Grouped view for dashboards: totals, most searched terms, terms that found
 * nothing, and a per-day trend. Filters: ?from=&to=&limit=
 */
export const adminGetSearchQuerySummary: RequestHandler = async (req, res) => {
  try {
    const { from, to, limit = 20 } = req.query;
    const dateFilter = buildDateFilter(from, to);
    const topLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);

    const [totals] = await SearchQuery.aggregate([
      { $match: dateFilter },
      {
        $group: {
          _id: null,
          totalSearches: { $sum: 1 },
          uniqueTerms: { $addToSet: "$normalizedQuery" },
          uniqueSessions: { $addToSet: "$sessionId" },
          noResultSearches: {
            $sum: { $cond: [{ $eq: ["$hasResults", false] }, 1, 0] },
          },
        },
      },
      {
        $project: {
          _id: 0,
          totalSearches: 1,
          noResultSearches: 1,
          uniqueTerms: { $size: "$uniqueTerms" },
          uniqueSessions: { $size: "$uniqueSessions" },
        },
      },
    ]);

    const topQueries = await SearchQuery.aggregate([
      { $match: dateFilter },
      {
        $group: {
          _id: "$normalizedQuery",
          count: { $sum: 1 },
          // Keep one readable version of the term as the customer typed it.
          sampleQuery: { $first: "$query" },
          lastSearchedAt: { $max: "$createdAt" },
          avgResultCount: { $avg: "$resultCount" },
          noResultCount: {
            $sum: { $cond: [{ $eq: ["$hasResults", false] }, 1, 0] },
          },
        },
      },
      { $sort: { count: -1, lastSearchedAt: -1 } },
      { $limit: topLimit },
      {
        $project: {
          _id: 0,
          query: "$sampleQuery",
          normalizedQuery: "$_id",
          count: 1,
          lastSearchedAt: 1,
          noResultCount: 1,
          avgResultCount: { $round: ["$avgResultCount", 1] },
        },
      },
    ]);

    const noResultQueries = await SearchQuery.aggregate([
      { $match: { ...dateFilter, hasResults: false } },
      {
        $group: {
          _id: "$normalizedQuery",
          count: { $sum: 1 },
          sampleQuery: { $first: "$query" },
          lastSearchedAt: { $max: "$createdAt" },
        },
      },
      { $sort: { count: -1, lastSearchedAt: -1 } },
      { $limit: topLimit },
      {
        $project: {
          _id: 0,
          query: "$sampleQuery",
          normalizedQuery: "$_id",
          count: 1,
          lastSearchedAt: 1,
        },
      },
    ]);

    const dailyTrend = await SearchQuery.aggregate([
      { $match: dateFilter },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } },
          count: { $sum: 1 },
          noResultCount: {
            $sum: { $cond: [{ $eq: ["$hasResults", false] }, 1, 0] },
          },
        },
      },
      { $sort: { _id: 1 } },
      { $project: { _id: 0, date: "$_id", count: 1, noResultCount: 1 } },
    ]);

    return res.status(200).json({
      success: true,
      message: "Search query summary retrieved successfully",
      result: {
        totals: totals ?? {
          totalSearches: 0,
          noResultSearches: 0,
          uniqueTerms: 0,
          uniqueSessions: 0,
        },
        topQueries,
        noResultQueries,
        dailyTrend,
      },
    });
  } catch (error: any) {
    return res.status(500).json({
      success: false,
      message: "Failed to get search query summary",
      error: error?.message,
    });
  }
};
