import { HttpStatusCode } from "axios";
import { RequestHandler } from "express";
import AssistantTurnLog from "../AdminModels/AssistantTurnLogModel";
import AssistantUsage from "../AdminModels/AssistantUsageModel";
import { loadMonthlyBudget } from "../assistant/geminiKey";
import { isSuperAdmin } from "./AssistantSettingsController";

const DAY_MS = 86_400_000;
/** Bangladesh has no daylight saving. */
const DHAKA_MS = 6 * 60 * 60 * 1000;
const PERIODS = [1, 7, 30, 90];

const dayOf = (time: number) => new Date(time + DHAKA_MS).toISOString().slice(0, 10);

const SUMS = {
  requests: { $sum: 1 },
  failed: { $sum: { $cond: ["$ok", 0, 1] } },
  inputTokens: { $sum: "$inputTokens" },
  outputTokens: { $sum: "$outputTokens" },
  costUsd: { $sum: "$costUsd" },
};

/** Advance AI's own count of its Gemini use, for the last `days` days in Dhaka. */
export const getAssistantUsage: RequestHandler = async (req, res) => {
  if (!isSuperAdmin(req, res)) return;
  const days = Number(req.query.days ?? 7);
  if (!PERIODS.includes(days)) {
    return res.status(HttpStatusCode.BadRequest).json({ success: false, message: "Choose 1, 7, 30 or 90 days." });
  }
  try {
    const today = Date.parse(`${dayOf(Date.now())}T00:00:00Z`) - DHAKA_MS;
    const from = new Date(today - (days - 1) * DAY_MS);
    const [year, month, date] = dayOf(Date.now()).split("-").map(Number);
    const monthStart = new Date(Date.UTC(year, month - 1, 1) - DHAKA_MS);
    const match = { $match: { createdAt: { $gte: from } } };
    const withName = [
      { $lookup: { from: "users", localField: "_id", foreignField: "_id", as: "user" } },
      { $set: { name: { $arrayElemAt: ["$user.name", 0] }, role: { $arrayElemAt: ["$user.role", 0] } } },
      { $unset: "user" },
    ];

    const [[usage], [turns], first, [thisMonth], monthlyBudgetUsd] = await Promise.all([
      AssistantUsage.aggregate([
        match,
        {
          $facet: {
            totals: [
              {
                $group: {
                  _id: null,
                  ...SUMS,
                  cachedTokens: { $sum: "$cachedTokens" },
                  unpriced: { $sum: { $cond: [{ $eq: [{ $type: "$costUsd" }, "missing"] }, 1, 0] } },
                },
              },
            ],
            byDay: [
              { $group: { _id: { $dateToString: { date: "$createdAt", format: "%Y-%m-%d", timezone: "+06:00" } }, ...SUMS } },
            ],
            byModel: [
              {
                $group: {
                  _id: "$modelId",
                  ...SUMS,
                  averageMs: { $avg: { $cond: ["$ok", "$durationMs", null] } },
                  priced: { $max: { $cond: [{ $and: ["$ok", { $ne: [{ $type: "$costUsd" }, "missing"] }] }, true, false] } },
                },
              },
              { $sort: { requests: -1 } },
            ],
            byAdmin: [
              { $match: { kind: "chat", userId: { $exists: true } } },
              { $group: { _id: "$userId", ...SUMS } },
              { $sort: { costUsd: -1, inputTokens: -1 } },
              { $limit: 50 },
              ...withName,
            ],
            problems: [
              { $match: { ok: false } },
              { $group: { _id: { model: "$modelId", status: "$status", reason: "$reason" }, count: { $sum: 1 }, last: { $max: "$createdAt" } } },
              { $sort: { last: -1 } },
              { $limit: 20 },
            ],
          },
        },
      ]),
      AssistantTurnLog.aggregate([
        match,
        {
          $facet: {
            totals: [{ $group: { _id: null, questions: { $sum: 1 }, averageMs: { $avg: "$durationMs" } } }],
            byAdmin: [{ $group: { _id: "$userId", questions: { $sum: 1 } } }],
            tools: [
              { $unwind: "$tools" },
              { $group: { _id: "$tools.name", count: { $sum: 1 }, failed: { $sum: { $cond: ["$tools.ok", 0, 1] } } } },
              { $sort: { count: -1 } },
            ],
          },
        },
      ]),
      AssistantUsage.findOne().sort({ createdAt: 1 }).select("createdAt").lean(),
      AssistantUsage.aggregate([
        { $match: { createdAt: { $gte: monthStart } } },
        { $group: { _id: null, costUsd: { $sum: "$costUsd" }, requests: { $sum: 1 } } },
      ]),
      loadMonthlyBudget(),
    ]);

    const empty = { requests: 0, failed: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
    const clean = ({ _id, ...rest }: any) => rest;
    const dayRows = new Map<string, any>(usage.byDay.map((row: any) => [row._id, clean(row)]));
    const questionsBy = new Map<string, number>(turns.byAdmin.map((row: any) => [String(row._id), row.questions]));

    return res.status(HttpStatusCode.Ok).json({
      success: true,
      days,
      /** When counting began: earlier use is in no figure here. */
      countedSince: first?.createdAt ?? null,
      month: {
        costUsd: thisMonth?.costUsd ?? 0,
        requests: thisMonth?.requests ?? 0,
        budgetUsd: monthlyBudgetUsd,
        day: date,
        days: new Date(Date.UTC(year, month, 0)).getUTCDate(),
      },
      totals: {
        ...empty,
        cachedTokens: 0,
        unpriced: 0,
        ...(usage.totals[0] ? clean(usage.totals[0]) : {}),
        questions: turns.totals[0]?.questions ?? 0,
        averageReplyMs: Math.round(turns.totals[0]?.averageMs ?? 0),
      },
      byDay: Array.from({ length: days }, (_, i) => {
        const day = dayOf(from.getTime() + i * DAY_MS);
        return { day, ...empty, ...dayRows.get(day) };
      }),
      byModel: usage.byModel.map((row: any) => ({ model: row._id, ...clean(row), averageMs: Math.round(row.averageMs ?? 0) })),
      byAdmin: usage.byAdmin.map(({ _id, name, role, ...row }: any) => ({
        id: String(_id),
        name: name || "Deleted user",
        role: role ?? "",
        questions: questionsBy.get(String(_id)) ?? 0,
        ...row,
      })),
      tools: turns.tools.map((row: any) => ({ name: row._id, ...clean(row) })),
      problems: usage.problems.map((row: any) => ({ ...row._id, count: row.count, last: row.last })),
    });
  } catch (error: any) {
    console.error(`assistant usage: reading failed (${error?.name ?? "Error"})`);
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Something went wrong. Please try again." });
  }
};
