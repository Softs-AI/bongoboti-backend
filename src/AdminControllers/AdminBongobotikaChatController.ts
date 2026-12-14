import { RequestHandler } from "express";
import { BongobotikaChatSession, BongobotikaChatTurn } from "../Models/BongobotikaChatModel";

/*
|------------------------------------------------------------------------------
| Admin: Bongobotika chat history
|------------------------------------------------------------------------------
|   GET /admin/bongobotika-chats/list      newest-active conversations, paged
|   GET /admin/bongobotika-chats/summary   counts and research breakdowns
|   GET /admin/bongobotika-chats/:sessionId  one conversation, every exchange
|
| The list and the summary take the same filters, so the numbers at the top of
| the page always describe the rows underneath them.
*/

/** Cap on sessions a message-text search or a filtered summary will consider. */
const MAX_MATCHED_SESSIONS = 20000;

const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** ?from / ?to (yyyy-mm-dd) as a range on `field`. */
const buildDateRange = (field: string, from?: unknown, to?: unknown) => {
  const range: any = {};
  if (typeof from === "string" && from) {
    const start = new Date(from);
    if (!isNaN(start.getTime())) {
      start.setHours(0, 0, 0, 0);
      range.$gte = start;
    }
  }
  if (typeof to === "string" && to) {
    const end = new Date(to);
    if (!isNaN(end.getTime())) {
      end.setHours(23, 59, 59, 999);
      range.$lte = end;
    }
  }
  return Object.keys(range).length ? { [field]: range } : {};
};

/**
 * The session filter for the list and summary.
 *
 * `search` matches a session or visitor id directly, and also anything either
 * side said in any exchange — the research use: "who asked about melasma?".
 */
const buildSessionFilter = async (query: any) => {
  const { search, from, to, customerType, hasProducts, hasErrors, language } =
    query;

  const filter: any = { ...buildDateRange("lastMessageAt", from, to) };

  if (customerType === "registered") filter.userId = { $exists: true };
  if (customerType === "guest") filter.userId = { $exists: false };
  if (hasProducts === "true") filter.productsShownCount = { $gt: 0 };
  if (hasProducts === "false") filter.productsShownCount = 0;
  if (hasErrors === "true") filter.errorCount = { $gt: 0 };
  if (["bn", "en", "mixed"].includes(language)) filter.language = language;

  if (typeof search === "string" && search.trim()) {
    const term = escapeRegex(search.trim());
    const matchingSessionIds = await BongobotikaChatTurn.distinct("sessionId", {
      $or: [
        { userMessage: { $regex: term, $options: "i" } },
        { assistantMessage: { $regex: term, $options: "i" } },
        { "toolCalls.query": { $regex: term, $options: "i" } },
        { "products.name": { $regex: term, $options: "i" } },
      ],
    });

    filter.$or = [
      { sessionId: { $regex: term, $options: "i" } },
      { visitorId: { $regex: term, $options: "i" } },
      { sessionId: { $in: matchingSessionIds.slice(0, MAX_MATCHED_SESSIONS) } },
    ];
  }

  return filter;
};

/** True when the filter narrows sessions by more than the date range, so the
 * turn-level breakdowns must be restricted to those sessions too. */
const hasNonDateCriteria = (filter: any) =>
  Object.keys(filter).some((key) => key !== "lastMessageAt");

export const adminGetBongobotikaChatList: RequestHandler = async (req, res) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.size) || 20, 1), 100);
    const skip = (Math.max(Number(req.query.page) || 1, 1) - 1) * limit;
    const filter = await buildSessionFilter(req.query);

    const [totalCount, results] = await Promise.all([
      BongobotikaChatSession.countDocuments(filter),
      BongobotikaChatSession.find(filter)
        .sort({ lastMessageAt: -1 })
        .skip(skip)
        .limit(limit)
        .select("-userAgent -ip")
        .populate("userId", "name mobileNumber email")
        .lean(),
    ]);

    return res.status(200).json({
      success: true,
      message: "Bongobotika chats retrieved successfully",
      results: results.map(({ userId, ...row }: any) => ({
        ...row,
        user: userId ?? null,
      })),
      totalCount,
      totalPage: Math.ceil(totalCount / limit) || 1,
    });
  } catch (error: any) {
    return res.status(500).json({
      success: false,
      message: "Failed to get Bongobotika chats",
      error: error?.message,
    });
  }
};

export const adminGetBongobotikaChatSummary: RequestHandler = async (req, res) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 50);
    const sessionFilter = await buildSessionFilter(req.query);

    // Turn-level breakdowns follow the same date range (on when the message
    // was sent) and, when other filters are set, the same sessions.
    const turnFilter: any = buildDateRange(
      "createdAt",
      req.query.from,
      req.query.to,
    );
    if (hasNonDateCriteria(sessionFilter)) {
      const sessionIds = await BongobotikaChatSession.find(sessionFilter)
        .limit(MAX_MATCHED_SESSIONS)
        .distinct("sessionId");
      turnFilter.sessionId = { $in: sessionIds };
    }

    const [sessionTotals, languages, turnFacets] = await Promise.all([
      BongobotikaChatSession.aggregate([
        { $match: sessionFilter },
        {
          $group: {
            _id: null,
            totalSessions: { $sum: 1 },
            totalTurns: { $sum: "$turnCount" },
            registeredSessions: {
              $sum: { $cond: [{ $ifNull: ["$userId", false] }, 1, 0] },
            },
            sessionsWithProducts: {
              $sum: { $cond: [{ $gt: ["$productsShownCount", 0] }, 1, 0] },
            },
            sessionsWithErrors: {
              $sum: { $cond: [{ $gt: ["$errorCount", 0] }, 1, 0] },
            },
            visitors: { $addToSet: "$visitorId" },
          },
        },
      ]),
      BongobotikaChatSession.aggregate([
        { $match: sessionFilter },
        { $group: { _id: "$language", count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ]),
      BongobotikaChatTurn.aggregate([
        { $match: turnFilter },
        {
          $facet: {
            // What the assistant turned customers' words into — the clearest
            // read on demand, including for things we don't stock.
            topSearches: [
              { $unwind: "$toolCalls" },
              {
                $match: {
                  "toolCalls.name": "search_products",
                  "toolCalls.query": { $ne: "" },
                },
              },
              {
                $group: {
                  _id: { $toLower: "$toolCalls.query" },
                  count: { $sum: 1 },
                },
              },
              { $sort: { count: -1 } },
              { $limit: limit },
            ],
            topProducts: [
              { $unwind: "$products" },
              {
                $group: {
                  _id: "$products.slug",
                  name: { $first: "$products.name" },
                  brand: { $first: "$products.brand" },
                  code: { $first: "$products.code" },
                  count: { $sum: 1 },
                },
              },
              { $sort: { count: -1 } },
              { $limit: limit },
            ],
            statuses: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
            latency: [
              { $match: { status: "completed", latencyMs: { $gt: 0 } } },
              { $group: { _id: null, average: { $avg: "$latencyMs" } } },
            ],
            dailyTrend: [
              {
                $group: {
                  _id: {
                    $dateToString: {
                      format: "%Y-%m-%d",
                      date: "$createdAt",
                      timezone: "Asia/Dhaka",
                    },
                  },
                  turns: { $sum: 1 },
                  sessions: { $addToSet: "$sessionId" },
                },
              },
              {
                $project: {
                  _id: 0,
                  date: "$_id",
                  turns: 1,
                  sessions: { $size: "$sessions" },
                },
              },
              { $sort: { date: 1 } },
            ],
          },
        },
      ]),
    ]);

    const totals = sessionTotals[0] ?? {};
    const facets = turnFacets[0] ?? {};
    const totalSessions = totals.totalSessions ?? 0;

    return res.status(200).json({
      success: true,
      message: "Bongobotika chat summary retrieved successfully",
      result: {
        totals: {
          totalSessions,
          totalTurns: totals.totalTurns ?? 0,
          averageTurns: totalSessions
            ? Math.round(((totals.totalTurns ?? 0) / totalSessions) * 10) / 10
            : 0,
          registeredSessions: totals.registeredSessions ?? 0,
          sessionsWithProducts: totals.sessionsWithProducts ?? 0,
          sessionsWithErrors: totals.sessionsWithErrors ?? 0,
          uniqueVisitors: (totals.visitors ?? []).filter(Boolean).length,
          averageLatencyMs: Math.round(facets.latency?.[0]?.average ?? 0),
        },
        languages: languages.map((row: any) => ({
          label: row._id || "unknown",
          count: row.count,
        })),
        statuses: (facets.statuses ?? []).map((row: any) => ({
          label: row._id,
          count: row.count,
        })),
        topSearches: (facets.topSearches ?? []).map((row: any) => ({
          label: row._id,
          count: row.count,
        })),
        topProducts: (facets.topProducts ?? []).map((row: any) => ({
          slug: row._id,
          name: row.name,
          brand: row.brand,
          code: row.code,
          count: row.count,
        })),
        dailyTrend: facets.dailyTrend ?? [],
      },
    });
  } catch (error: any) {
    return res.status(500).json({
      success: false,
      message: "Failed to get Bongobotika chat summary",
      error: error?.message,
    });
  }
};

export const adminGetBongobotikaChatDetails: RequestHandler = async (req, res) => {
  try {
    const { sessionId } = req.params;

    const [session, turns] = await Promise.all([
      BongobotikaChatSession.findOne({ sessionId })
        .populate("userId", "name mobileNumber email")
        .lean(),
      BongobotikaChatTurn.find({ sessionId }).sort({ turnIndex: 1 }).lean(),
    ]);

    if (!session) {
      return res
        .status(404)
        .json({ success: false, message: "Conversation not found" });
    }

    const { userId, ...rest } = session as any;

    return res.status(200).json({
      success: true,
      message: "Bongobotika chat retrieved successfully",
      result: { session: { ...rest, user: userId ?? null }, turns },
    });
  } catch (error: any) {
    return res.status(500).json({
      success: false,
      message: "Failed to get Bongobotika chat",
      error: error?.message,
    });
  }
};
