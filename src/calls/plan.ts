import { Queue } from "bullmq";
import IncompleteOrders from "../AdminModels/IncompleteOrderModel";
import Order from "../Models/OrderModel";
import { noteActivity } from "../messenger/activity";
import { withTimeout } from "../Utils/withTimeout";
import { bullRedisConnection } from "../workers/redisConnection";
import { callbackTime, MAX_ASKED_CALLS, spokenTime, whyNotCall, whyNotCallOrder } from "./rules";
import { callSettings } from "./settings";

/** Automatic calls that wait for their time. The worker is in queue.ts. */

export const QUEUE = "confirmation-calls";
/** Between a call that nobody answered and the next one. */
export const RETRY_AFTER_MS = 30 * 60 * 1000;

const queue = new Queue(QUEUE, {
  connection: bullRedisConnection,
  defaultJobOptions: { attempts: 1, removeOnComplete: 100, removeOnFail: 100 },
});

export type CallJob =
  /** updatedAt: the draft's last change when this was planned; a later change plans its own. */
  | { sessionId: string; updatedAt: number }
  | { orderId: string }
  /** The time a customer asked for; another time plans its own. */
  | { sessionId: string; callAt: number }
  /** Looks whether this call went out. */
  | { checkRef: string };

export const addJob = (job: CallJob, delay: number) =>
  withTimeout(queue.add("call", job, { delay }), "Redis is not reachable");

/** Longer than the call engine takes to answer and to make the voice. */
const CHECK_AFTER_MS = 90 * 1000;

/** A restart of this server right after the claim would leave the call unplaced, so somebody looks later. */
export const planCheck = (ref: string) => addJob({ checkRef: ref }, CHECK_AFTER_MS).catch(() => undefined);

/** Plans the call for a draft that was just saved. Returns whether one is planned. */
export const planCall = async (sessionId: string): Promise<boolean> => {
  const settings = await callSettings();
  if (!settings.enabled || !settings.connected) return false;
  const draft: any = await IncompleteOrders.findOne({ sessionId }).lean();
  if (!draft || whyNotCall(draft, false)) return false;
  await addJob({ sessionId, updatedAt: Number(draft.updatedAt) }, settings.waitSeconds * 1000);
  return true;
};

/** Plans a call at the time the customer asked for. `forTeam`: only a person can do it. */
export const planCallback = async (sessionId: string, time: unknown, until: unknown): Promise<{ content: string; isError?: boolean } | { forTeam: string; when: string }> => {
  const [settings, draft] = await Promise.all([callSettings(), IncompleteOrders.findOne({ sessionId }).lean() as Promise<any>]);
  const at = callbackTime(time, until, Date.now(), settings.fromHour, settings.toHour);
  if ("problem" in at) return { content: at.problem, isError: true };
  const when = spokenTime(at);
  const forTeam = { forTeam: `Call them at ${when}${draft ? `: ${draft.phoneNumber}` : ""}`, when };
  if (!settings.enabled || !settings.connected || draft?.status !== "Pending") return forTeam;
  if ((draft.confirmationCall?.attempts ?? 0) >= MAX_ASKED_CALLS) return forTeam;
  const keep = (change: object) => IncompleteOrders.updateOne({ _id: draft._id }, change, { timestamps: false });
  await keep({ $set: { callAt: at } });
  try {
    await addJob({ sessionId, callAt: Number(at) }, Math.max(0, Number(at) - Date.now()));
  } catch {
    await keep({ $unset: { callAt: 1 } });
    return forTeam;
  }
  void noteActivity(String(draft.sessionId).slice("messenger-".length), { kind: "call_asked", callAt: at });
  return {
    content: `Planned: our call comes at ${when}. Tell the customer that time in your own words, and ask them to keep the phone near.${draft.deliveryAddress ? "" : " The delivery address is still missing, and without it there is no call: ask for it now."}`,
  };
};

/** Plans the call for an order that a customer just placed on the website. Never throws: the order stands without it. */
export const planOrderCall = async (order: any): Promise<void> => {
  try {
    // "manual" orders are typed in by staff, who have spoken to the customer.
    if (order.orderType !== "auto" || whyNotCallOrder(order, false)) return;
    const settings = await callSettings();
    if (!settings.websiteEnabled || !settings.connected) return;
    await addJob({ orderId: String(order._id) }, settings.waitSeconds * 1000);
  } catch (error: any) {
    console.error(`calls: could not plan an order's call (${error?.name ?? "Error"})`);
  }
};

const DAY = 24 * 60 * 60 * 1000;
const DHAKA = 6 * 60 * 60 * 1000;
export const startOfToday = () => new Date(Math.floor((Date.now() + DHAKA) / DAY) * DAY - DHAKA);
/** The same number is not called for another order within this time: anybody can type any number. */
const SAME_NUMBER_MS = 12 * 60 * 60 * 1000;

export const LIMIT_REACHED = "Today's limit of automatic calls is reached.";

/** What stops an automatic call about any order. `phone` is in the 11-digit form. */
export const autoCallLimit = async (id: unknown, phone: string, dailyLimit: number): Promise<string | null> => {
  const recent = {
    _id: { $ne: id },
    phoneNumber: { $in: [phone, `88${phone}`, `+88${phone}`] },
    "confirmationCall.at": { $gt: new Date(Date.now() - SAME_NUMBER_MS) },
  };
  const since = { "confirmationCall.at": { $gte: startOfToday() }, "confirmationCall.auto": true };
  const [draft, order, drafts, orders] = await Promise.all([
    IncompleteOrders.exists(recent),
    Order.exists(recent),
    IncompleteOrders.countDocuments(since),
    Order.countDocuments(since),
  ]);
  if (draft || order) return "This number was called about another order just now.";
  return drafts + orders >= dailyLimit ? LIMIT_REACHED : null;
};
