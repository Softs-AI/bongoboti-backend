import { RequestHandler } from "express";
import mongoose from "mongoose";
import { AutomationOptOut, AutomationRule, AutomationRun } from "../AdminModels/AutomationModels";
import { findSubjects } from "../automation/find";
import { fits, readRule, render } from "../automation/rules";
import { AddNewHistory } from "../Utils/HistoryUtils";
import { BD_PHONE_HINT, normaliseBdPhone } from "../Utils/phoneNumber";
import { isSmsConfigured } from "../Utils/SendMessage";

const PAGE_SIZE = 30;
const MAX_RULES = 50;
const DAY = 24 * 60 * 60 * 1000;
/** They write to customers, so only those who run the shop make them. */
const ROLES = ["super-admin", "admin"];

const fail = (res: any, status: number, message: string) => res.status(status).json({ success: false, message });
const failed = (res: any, what: string, error: any) => {
  console.error(`automation admin: ${what} failed (${error?.name ?? "Error"})`);
  return fail(res, 500, "Something went wrong. Please try again.");
};

export const automationRolesOnly: RequestHandler = (req, res, next) =>
  ROLES.includes(req.body?.user?.role) ? next() : fail(res, 403, "Your role cannot open the automation rules.");

export const validRuleId: RequestHandler = (req, res, next) => (mongoose.isValidObjectId(req.params.id) ? next() : fail(res, 404, "Rule not found"));

const log = (req: any, title: string, descriptions: string) => AddNewHistory({ userId: req.body.user._id, title, descriptions });

export const listRules: RequestHandler = async (_req, res) => {
  try {
    const [rules, counts] = await Promise.all([
      AutomationRule.find().select("-outOfStock").sort({ createdAt: -1 }).lean(),
      AutomationRun.aggregate([
        { $match: { createdAt: { $gte: new Date(Date.now() - 30 * DAY) } } },
        { $group: { _id: { rule: "$ruleId", status: "$status" }, n: { $sum: 1 }, last: { $max: "$finishedAt" } } },
      ]),
    ]);
    const of = (id: unknown, status: string) => counts.find((c: any) => String(c._id.rule) === String(id) && c._id.status === status);
    return res.json({
      success: true,
      smsReady: await isSmsConfigured(),
      results: rules.map((rule) => ({
        ...rule,
        last30Days: Object.fromEntries(["done", "skipped", "failed", "waiting"].map((s) => [s, of(rule._id, s)?.n ?? 0])),
        lastDoneAt: of(rule._id, "done")?.last ?? null,
      })),
    });
  } catch (error) {
    return failed(res, "list", error);
  }
};

export const createRule: RequestHandler = async (req, res) => {
  try {
    const read = readRule(req.body);
    if ("problem" in read) return fail(res, 400, read.problem);
    if ((await AutomationRule.countDocuments()) >= MAX_RULES) return fail(res, 400, `There can be at most ${MAX_RULES} rules.`);
    const by = req.body.user.name ?? "";
    // Always off at first: turning it on is a step of its own.
    const rule = await AutomationRule.create({ ...read.rule, enabled: false, createdBy: by, updatedBy: by });
    await log(req, "Automation rule added", read.rule.name);
    return res.status(201).json({ success: true, id: String(rule._id) });
  } catch (error) {
    return failed(res, "create", error);
  }
};

/** A changed rule starts afresh, so what waits by the old wording or delay is dropped. */
const dropWaiting = (ruleId: string, note: string) =>
  AutomationRun.updateMany({ ruleId, status: "waiting" }, { $set: { status: "skipped", note, finishedAt: new Date() } });

export const updateRule: RequestHandler = async (req, res) => {
  try {
    const read = readRule(req.body);
    if ("problem" in read) return fail(res, 400, read.problem);
    const rule = await AutomationRule.findByIdAndUpdate(req.params.id, {
      $set: { ...read.rule, enabledAt: new Date(), updatedBy: req.body.user.name ?? "" },
      $unset: { outOfStock: 1 },
    }).lean();
    if (!rule) return fail(res, 404, "Rule not found");
    await dropWaiting(req.params.id, "The rule was changed.");
    await log(req, "Automation rule changed", read.rule.name);
    return res.json({ success: true });
  } catch (error) {
    return failed(res, "update", error);
  }
};

export const switchRule: RequestHandler = async (req, res) => {
  try {
    const { enabled } = req.body ?? {};
    if (typeof enabled !== "boolean") return fail(res, 400, "Nothing to change");
    const rule = await AutomationRule.findByIdAndUpdate(req.params.id, {
      $set: { enabled, ...(enabled ? { enabledAt: new Date() } : {}), updatedBy: req.body.user.name ?? "" },
      $unset: { outOfStock: 1 },
    }).lean();
    if (!rule) return fail(res, 404, "Rule not found");
    if (!enabled) await dropWaiting(req.params.id, "The rule was turned off.");
    await log(req, enabled ? "Automation rule turned on" : "Automation rule turned off", rule.name);
    return res.json({ success: true });
  } catch (error) {
    return failed(res, "switch", error);
  }
};

export const deleteRule: RequestHandler = async (req, res) => {
  try {
    const rule = await AutomationRule.findByIdAndDelete(req.params.id).lean();
    if (!rule) return fail(res, 404, "Rule not found");
    await dropWaiting(req.params.id, "The rule was deleted.");
    await log(req, "Automation rule deleted", rule.name);
    return res.json({ success: true });
  } catch (error) {
    return failed(res, "delete", error);
  }
};

/** What the rule would have found in the last week. Sends and saves nothing. */
export const previewRule: RequestHandler = async (req, res) => {
  try {
    const read = readRule(req.body);
    if ("problem" in read) return fail(res, 400, read.problem);
    // Only a comparison over time shows what comes back.
    if (read.rule.trigger === "back_in_stock") return res.json({ success: true, count: null, examples: [] });
    const { subjects } = await findSubjects(read.rule, new Date(Date.now() - 7 * DAY));
    const found = subjects.filter((s) => fits(read.rule.conditions, s.facts));
    return res.json({ success: true, count: found.length, examples: found.slice(0, 3).map((s) => ({ label: s.label, text: render(read.rule.text, s.facts) })) });
  } catch (error) {
    return failed(res, "preview", error);
  }
};

export const listRuns: RequestHandler = async (req, res) => {
  try {
    const page = Math.max(Number(req.query.page) || 1, 1);
    const status = ["waiting", "done", "skipped", "failed"].find((s) => s === req.query.status);
    const ruleId = mongoose.isValidObjectId(req.query.rule) ? String(req.query.rule) : "";
    const filter: any = { ...(status ? { status } : {}), ...(ruleId ? { ruleId } : {}) };
    const [runs, totalCount] = await Promise.all([
      AutomationRun.find(filter).sort({ createdAt: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).lean(),
      AutomationRun.countDocuments(filter),
    ]);
    return res.json({
      success: true,
      results: runs.map((r) => ({
        _id: r._id,
        ruleName: r.ruleName,
        label: r.subject.label,
        kind: r.subject.kind,
        id: r.subject.id,
        conversationId: r.subject.conversationId,
        status: r.status === "running" ? "waiting" : r.status,
        note: r.note,
        attempts: r.attempts,
        at: r.finishedAt ?? r.dueAt,
      })),
      totalCount,
      totalPage: Math.ceil(totalCount / PAGE_SIZE) || 1,
    });
  } catch (error) {
    return failed(res, "runs", error);
  }
};

export const listOptOuts: RequestHandler = async (_req, res) => {
  try {
    return res.json({ success: true, results: await AutomationOptOut.find().sort({ createdAt: -1 }).limit(500).select("phone by createdAt").lean() });
  } catch (error) {
    return failed(res, "opt-outs", error);
  }
};

export const addOptOut: RequestHandler = async (req, res) => {
  try {
    const phone = normaliseBdPhone(req.body?.phone);
    if (!phone) return fail(res, 400, BD_PHONE_HINT);
    await AutomationOptOut.updateOne({ phone }, { $setOnInsert: { by: req.body.user.name ?? "" } }, { upsert: true });
    return res.json({ success: true });
  } catch (error) {
    return failed(res, "add opt-out", error);
  }
};

export const removeOptOut: RequestHandler = async (req, res) => {
  try {
    await AutomationOptOut.deleteOne({ _id: req.params.id });
    return res.json({ success: true });
  } catch (error) {
    return failed(res, "remove opt-out", error);
  }
};
