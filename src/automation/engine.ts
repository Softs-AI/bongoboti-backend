import { AutomationOptOut, AutomationRule, AutomationRun, AutomationRuleDocument, AutomationRunDocument } from "../AdminModels/AutomationModels";
import MessengerConversation from "../AdminModels/MessengerConversationModel";
import { emailStaff } from "../messenger/alerts";
import { canReply } from "../messenger/events";
import { alertEmails, sendAndStoreText } from "../messenger/queue";
import { isRestriction, loadRestriction } from "../messenger/restriction";
import Users from "../Models/UserModels";
import { createAdminNotification } from "../Utils/AdminNotifications";
import { normaliseBdPhone } from "../Utils/phoneNumber";
import { isSmsConfigured, SendMessageToSingleNumber } from "../Utils/SendMessage";
import { findSubjects, whyNot } from "./find";
import { dayStart, fits, isMarketing, Outcome, render, Rule, settle, Subject, waitForDay } from "./rules";

/**
 * Runs the rules that admins make in the panel. Every match is saved first,
 * under a key that exists once, and is claimed before anything is sent: so
 * neither a restart nor a second server can do it twice.
 */

const EVERY_MS = 60 * 1000;
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const AT_ONCE = 50;
/** A run that is cut off may have sent its message already, so it is not repeated. */
const CUT_OFF_MS = 5 * MINUTE;
/** Found this late, as after the server was down, a message to a customer no longer fits. */
const TOO_LATE_MS = 6 * 60 * MINUTE;

const linkOf = ({ kind, id, conversationId }: Subject) =>
  kind === "order" ? `/orders/${id}` : kind === "product" ? `/products/edit/${id}` : conversationId ? `/messenger?conversation=${conversationId}` : "/orders?type=incomplete";

/** Saves what the rule found. What is there already stays as it is. */
export const plan = async (rule: AutomationRuleDocument, subjects: Subject[]): Promise<void> => {
  const fitting = subjects.filter((s) => fits(rule.conditions, s.facts));
  if (!fitting.length) return;
  const keyOf = (s: Subject) => `${rule._id}:${s.key}`;
  const known = new Set(await AutomationRun.distinct("key", { key: { $in: fitting.map(keyOf) } }));
  const isLate = (s: Subject) => rule.action !== "notify" && Number(s.since) + rule.delayMinutes * MINUTE < Date.now() - TOO_LATE_MS;
  const runs = fitting
    .filter((s) => !known.has(keyOf(s)) && !isLate(s))
    .map((subject) => ({
      ruleId: rule._id,
      ruleName: rule.name,
      key: keyOf(subject),
      subject,
      marketing: isMarketing(rule),
      dueAt: new Date(Number(subject.since) + rule.delayMinutes * MINUTE),
    }));
  if (!runs.length) return;
  await AutomationRun.insertMany(runs, { ordered: false }).catch((error: any) => {
    // 11000: another server was faster with some of them.
    if (error?.code !== 11000) throw error;
  });
};

/** Whether this customer may hear from the rule now. */
const mayWrite = async (rule: Rule, run: AutomationRunDocument, customer: string, phone: string, now: number): Promise<Outcome | null> => {
  const wait = waitForDay(now);
  if (wait) return { did: "later", at: new Date(now + wait), note: "Waits until 9 AM." };
  if (phone && (await Users.exists({ mobileNumber: { $regex: `${phone.slice(-10)}$` }, isSuspended: true }))) return { did: "skip", note: "The customer is suspended." };
  if (!run.marketing) return null;
  if (phone && (await AutomationOptOut.exists({ phone }))) return { did: "skip", note: "The customer wants no such messages." };
  if (await AutomationRun.exists({ customer, marketing: true, status: "done", finishedAt: { $gte: new Date(now - DAY) } })) {
    return { did: "skip", note: "They got another automatic message in the last 24 hours." };
  }
  if (await AutomationRun.exists({ customer, ruleId: run.ruleId, status: "done", finishedAt: { $gte: new Date(now - 7 * DAY) } })) {
    return { did: "skip", note: "They got this one in the last 7 days." };
  }
  return null;
};

const act = async (rule: AutomationRuleDocument, run: AutomationRunDocument, now: number): Promise<Outcome> => {
  const { subject } = run;
  const reason = await whyNot(rule, subject);
  if (reason) return { did: "skip", note: reason };
  const today = await AutomationRun.countDocuments({ ruleId: rule._id, status: "done", finishedAt: { $gte: dayStart(now) } });
  if (today >= rule.dailyLimit) return { did: "skip", note: "The daily limit was reached." };
  const text = render(rule.text, subject.facts);

  if (rule.action === "notify") {
    const link = linkOf(subject);
    await createAdminNotification({ type: "automation", severity: "warning", title: rule.name, message: text, entityType: subject.kind === "draft" ? "order" : subject.kind, entityId: subject.id, entityLabel: subject.label, link });
    if (rule.byEmail) {
      const to = await alertEmails();
      if (to.length) void emailStaff(to, rule.name, text, link).catch(() => undefined);
    }
    return { did: "done" };
  }

  if (rule.action === "messenger") {
    if (!subject.conversationId) return { did: "skip", note: "The customer did not come from Messenger." };
    if (await loadRestriction()) return { did: "later", at: new Date(now + 30 * MINUTE), note: "Meta has paused the Page." };
    const chat = await MessengerConversation.findById(subject.conversationId).select("lastCustomerMessageAt noFollowUps").lean();
    if (!canReply(chat?.lastCustomerMessageAt, new Date(now))) return { did: "skip", note: "More than 24 hours since they wrote, so Meta takes no message." };
    if (run.marketing && chat?.noFollowUps) return { did: "skip", note: "The customer wants no such messages." };
    const stop = await mayWrite(rule, run, subject.conversationId, normaliseBdPhone(subject.phone), now);
    if (stop) return stop;
    await AutomationRun.updateOne({ _id: run._id }, { $set: { customer: subject.conversationId } });
    try {
      await sendAndStoreText(subject.conversationId, text, { from: "ai" });
    } catch (error: any) {
      if (isRestriction(error)) return { did: "later", at: new Date(now + 30 * MINUTE), note: "Meta has paused the Page." };
      return { did: "fail", note: `Meta: ${String(error?.message ?? "no answer").slice(0, 200)}` };
    }
    return { did: "done" };
  }

  const phone = normaliseBdPhone(subject.phone);
  if (!phone) return { did: "skip", note: "There is no valid phone number." };
  if (!(await isSmsConfigured())) return { did: "fail", note: "SMS is not set up on the Integration page." };
  const stop = await mayWrite(rule, run, phone, phone, now);
  if (stop) return stop;
  await AutomationRun.updateOne({ _id: run._id }, { $set: { customer: phone } });
  const answer = await SendMessageToSingleNumber({ phoneNumber: phone, message: text, userId: subject.userId ?? (undefined as any), isPromotional: run.marketing });
  if (answer?.outcome === "sent") return { did: "done" };
  const why = answer?.text || answer?.code;
  if (answer?.outcome === "refused") return { did: "retry", note: `The SMS gateway refused it${why ? ` (${why})` : ""}.` };
  // It may have gone out.
  return { did: "fail", note: answer ? `The SMS gateway did not confirm it${why ? ` (${why})` : ""}.` : "The SMS gateway did not answer." };
};

/** Staff hear once an hour at most that a rule fails. */
const reportFailure = async (rule: AutomationRuleDocument, run: AutomationRunDocument, note: string) => {
  const { modifiedCount } = await AutomationRule.updateOne(
    { _id: rule._id, $or: [{ failAlertedAt: null }, { failAlertedAt: { $lt: new Date(Date.now() - 60 * MINUTE) } }] },
    { $set: { failAlertedAt: new Date() } },
    { timestamps: false },
  );
  if (!modifiedCount) return;
  await createAdminNotification({ type: "automation", severity: "critical", title: `Automation failed: ${rule.name}`, message: `${run.subject.label}: ${note}`, entityType: "conversation", link: "/automation" });
};

const runDue = async (rules: Map<string, AutomationRuleDocument>) => {
  await AutomationRun.updateMany(
    { status: "running", startedAt: { $lt: new Date(Date.now() - CUT_OFF_MS) } },
    { $set: { status: "failed", note: "The server restarted in between. It is not repeated, as the message may have gone out.", finishedAt: new Date() } },
  );
  for (let i = 0; i < AT_ONCE; i++) {
    const now = Date.now();
    const run: AutomationRunDocument | null = await AutomationRun.findOneAndUpdate(
      { status: "waiting", dueAt: { $lte: new Date(now) } },
      { $set: { status: "running", startedAt: new Date(now) }, $inc: { attempts: 1 } },
      { sort: { dueAt: 1 }, new: true },
    ).lean();
    if (!run) return;
    const rule = rules.get(String(run.ruleId));
    const outcome: Outcome = rule
      ? await act(rule, run, now).catch((error: any): Outcome => ({ did: "fail", note: `Stopped unexpectedly (${error?.name ?? "Error"}).` }))
      : { did: "skip", note: "The rule was turned off." };
    const { set, failed } = settle(outcome, run.attempts, Date.now());
    await AutomationRun.updateOne({ _id: run._id }, { $set: set });
    if (failed && rule && "note" in outcome) await reportFailure(rule, run, outcome.note);
  }
};

let busy = false;
export const runAutomations = async () => {
  if (busy) return;
  busy = true;
  try {
    const rules: AutomationRuleDocument[] = await AutomationRule.find({ enabled: true }).lean();
    for (const rule of rules) {
      try {
        const { subjects, remember } = await findSubjects(rule, rule.enabledAt ?? new Date());
        await plan(rule, subjects);
        await remember();
      } catch (error: any) {
        console.error(`automation: a rule could not look (${error?.name ?? "Error"})`);
      }
    }
    await runDue(new Map(rules.map((rule) => [String(rule._id), rule])));
  } catch (error: any) {
    console.error(`automation: stopped (${error?.name ?? "Error"})`);
  } finally {
    busy = false;
  }
};

export const startAutomations = () => {
  setInterval(() => void runAutomations(), EVERY_MS).unref();
};
