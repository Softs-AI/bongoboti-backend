import { Queue, Worker } from "bullmq";
import IncompleteOrders from "../AdminModels/IncompleteOrderModel";
import { loadGeminiKey } from "../assistant/geminiKey";
import "../Models/ProductsModel";
import { emailStaff } from "../messenger/alerts";
import { DRAFT_PREFIX, settleTotal } from "../messenger/orderDraft";
import { alertEmails, callTeam, conversationLink, pingInbox, sendAndStoreText } from "../messenger/queue";
import { historyFor } from "../messenger/store";
import { createAdminNotification } from "../Utils/AdminNotifications";
import { withTimeout } from "../Utils/withTimeout";
import { bullRedisConnection } from "../workers/redisConnection";
import { CallEngineError, placeCall } from "./engine";
import { ACTIVE_STATUSES, fingerprintOf, waitForHours, whyNotCall } from "./rules";
import { callSettings, loadEngineKey } from "./settings";

const QUEUE = "confirmation-calls";
/** The customer often corrects something right after the order is saved. */
const SETTLE_MS = 90 * 1000;
/** The customer is not asked about the address more often than this. */
const ASK_AGAIN_MS = 6 * 60 * 60 * 1000;
/** The same number is not called for another order within this time: anybody can type any number. */
const SAME_NUMBER_MS = 12 * 60 * 60 * 1000;

const queue = new Queue(QUEUE, {
  connection: bullRedisConnection,
  defaultJobOptions: { attempts: 1, removeOnComplete: 100, removeOnFail: 100 },
});

interface CallJob {
  sessionId: string;
  /** The draft's last change when this was planned; a later change plans its own. */
  updatedAt: number;
}

/** Plans the call for a draft that was just saved. Returns whether one is planned. */
export const planCall = async (sessionId: string): Promise<boolean> => {
  const settings = await callSettings();
  if (!settings.enabled || !settings.connected) return false;
  const draft: any = await IncompleteOrders.findOne({ sessionId }).lean();
  if (!draft || whyNotCall(draft, false)) return false;
  const job: CallJob = { sessionId, updatedAt: Number(draft.updatedAt) };
  await withTimeout(queue.add("call", job, { delay: SETTLE_MS }), "Redis is not reachable");
  return true;
};

const failed = async (draft: any, reason: string) => {
  await IncompleteOrders.updateOne(
    { _id: draft._id },
    { $set: { "confirmationCall.status": "FAILED", "confirmationCall.reason": reason } },
    { timestamps: false },
  );
  await tellPanel(draft, "Confirmation call failed", `${draft.name} (${draft.phoneNumber}): ${reason}`, "warning");
};

const conversationOf = (draft: any) => String(draft.sessionId).slice(DRAFT_PREFIX.length);

const tellPanel = async (draft: any, title: string, message: string, severity: "info" | "warning") => {
  await createAdminNotification({
    type: "confirmation_call",
    severity,
    title,
    message,
    entityType: "conversation",
    entityId: conversationOf(draft),
    link: conversationLink(conversationOf(draft)),
  });
  pingInbox();
};

/** Finds the delivery charge from the address and tells the customer, or asks them. Returns why there is no total. */
const workOutTotal = async (draft: any): Promise<string | null> => {
  const conversationId = conversationOf(draft);
  const asked = Number(draft.placeAskedAt ?? 0) > Date.now() - ASK_AGAIN_MS;
  const settled = await settleTotal(draft);
  if (!settled.known && asked) return "The customer was asked whether the address is in Dhaka, and has not answered yet.";
  const last = (await historyFor(conversationId)).filter((m) => m.role === "user").pop()?.content ?? "";
  const latin = /[a-z]/i.test(last) && !/[\u0980-\u09ff]/.test(last);
  // Fails when the customer last wrote over 24 hours ago. The call says the total too.
  const sent = await sendAndStoreText(conversationId, latin ? settled.latin : settled.text, { from: "ai" }).then(
    () => true,
    () => false,
  );
  if (settled.known) return null;
  if (!sent) return "The address does not show whether it is in Dhaka, and Messenger did not take a message to ask. Call the customer yourself.";
  await IncompleteOrders.updateOne({ _id: draft._id }, { $set: { placeAskedAt: new Date() } }, { timestamps: false });
  return "The address does not show whether it is in Dhaka. The AI has just asked the customer in Messenger.";
};

/** Calls now. Returns why not, or null. */
export const callAbout = async (filter: { sessionId: string } | { _id: string }, byStaff: boolean): Promise<string | null> => {
  const find = () => IncompleteOrders.findOne(filter).populate("products.productDetails", "name price discountPrice").lean();
  let draft: any = await find();
  if (!draft) return "This order is not here any more.";
  if (!String(draft.sessionId).startsWith(DRAFT_PREFIX)) return "Only Messenger orders are called from here.";
  if (draft.status === "Pending" && draft.deliveryAddress && !draft.totalAmount) {
    const unclear = await workOutTotal(draft);
    if (unclear) return unclear;
    draft = await find();
    if (!draft) return "This order is not here any more.";
  }
  const reason = whyNotCall(draft, byStaff);
  if (reason) return reason;
  if (!byStaff) {
    const other = await IncompleteOrders.exists({
      _id: { $ne: draft._id },
      phoneNumber: draft.phoneNumber,
      "confirmationCall.at": { $gt: new Date(Date.now() - SAME_NUMBER_MS) },
    });
    if (other) return "This number was called about another order just now.";
  }
  const [settings, engineKey, geminiKey] = await Promise.all([callSettings(), loadEngineKey(), loadGeminiKey()]);
  if (!settings.connected || !engineKey) return "The call engine is not connected.";
  if (!geminiKey) return "Add a Gemini key on the Dalal Chat page first.";

  const before = draft.confirmationCall;
  const attempts = (before?.attempts ?? 0) + 1;
  const ref = `${draft._id}-${attempts}`;
  // Claims the draft, so two workers or two clicks cannot both call.
  const claimed = await IncompleteOrders.findOneAndUpdate(
    { _id: draft._id, ...(before?.ref ? { "confirmationCall.ref": before.ref } : { "confirmationCall.ref": { $exists: false } }) },
    { $set: { confirmationCall: { ref, status: "STARTING", attempts, fingerprint: fingerprintOf(draft), at: new Date() } } },
    { timestamps: false },
  );
  if (!claimed) return "A call to this customer is on its way already.";
  pingInbox();
  try {
    await placeCall(engineKey, {
      phone: draft.phoneNumber,
      order_id: ref,
      business_name: settings.shopName,
      customer_name: draft.name,
      items: draft.products
        .filter((p: any) => p.productDetails?.name)
        .map((p: any) => (p.quantity > 1 ? `${p.quantity.toLocaleString("bn-BD")}টি ${p.productDetails.name}` : p.productDetails.name)),
      amount_due: draft.totalAmount,
      delivery_note: settings.deliveryNote,
      agent_gender: settings.voice,
      gemini_api_key: geminiKey,
    });
    return null;
  } catch (error: any) {
    const problem = error instanceof CallEngineError ? error.message : "The call could not be placed.";
    await failed(draft, problem);
    return problem;
  }
};

const runJob = async ({ sessionId, updatedAt }: CallJob) => {
  const settings = await callSettings();
  if (!settings.enabled) return;
  const draft: any = await IncompleteOrders.findOne({ sessionId }).select("updatedAt").lean();
  if (!draft || Number(draft.updatedAt) > updatedAt) return;
  const wait = waitForHours(Date.now(), settings.fromHour, settings.toHour);
  if (wait > 0) {
    await queue.add("call", { sessionId, updatedAt }, { delay: wait + 1000 });
    return;
  }
  await callAbout({ sessionId }, false);
};

/** A status from the call engine. Repeats and late ones change nothing. */
export const recordCall = async (data: any): Promise<void> => {
  const ref = typeof data?.order_id === "string" ? data.order_id : "";
  const status = typeof data?.status === "string" ? data.status.slice(0, 40) : "";
  if (!ref || !status) return;
  const reason = typeof data.failure_reason === "string" ? data.failure_reason.slice(0, 200) : "";
  const draft: any = await IncompleteOrders.findOneAndUpdate(
    { "confirmationCall.ref": ref, "confirmationCall.status": { $in: ACTIVE_STATUSES } },
    { $set: { "confirmationCall.status": status, "confirmationCall.reason": reason } },
    { timestamps: false, new: true },
  )
    .populate("products.productDetails", "name")
    .lean();
  if (!draft) return;
  pingInbox();
  if (ACTIVE_STATUSES.includes(status)) return;

  const who = `${draft.name} (${draft.phoneNumber})`;
  if (status === "CONFIRMED") {
    const items = draft.products.map((p: any) => `${p.quantity} x ${p.productDetails?.name ?? "Deleted product"}`).join("\n");
    const to = await alertEmails();
    if (to.length) {
      void emailStaff(
        to,
        "Order confirmed by phone",
        `${who} confirmed this order.\n\n${items}\nTotal with delivery: ${draft.totalAmount} BDT\nAddress: ${draft.deliveryAddress}\n\nProcess the order in the admin panel.`,
        conversationLink(conversationOf(draft)),
      ).catch(() => undefined);
    }
    return tellPanel(draft, "Order confirmed by phone", `${who} pressed 1. Process the order.`, "info");
  }
  if (status === "HOLD") {
    // Emails too, like every customer who needs a person.
    await callTeam(conversationOf(draft), "A customer asked for a person in the call", `Call ${draft.phoneNumber} about the order`);
    return;
  }
  if (status === "CANCELLED") return tellPanel(draft, "Order cancelled by phone", `${who} pressed 2.`, "warning");
  if (status === "FAILED") return tellPanel(draft, "Confirmation call failed", `${who}: ${reason || "no reason given"}`, "warning");
  return tellPanel(draft, "No answer to the confirmation call", `${who} did not answer or chose nothing.`, "warning");
};

export const startCallWorker = () => {
  const worker = new Worker(QUEUE, (job) => runJob(job.data as CallJob), {
    connection: bullRedisConnection,
    concurrency: 3,
    // A call that a restart cut off may have been placed.
    maxStalledCount: 0,
  });
  worker.on("failed", (_job, error) => console.error(`calls: job failed (${error?.name ?? "Error"})`));
  worker.on("error", (error) => console.error(`calls: worker error (${error?.name ?? "Error"})`));
};
