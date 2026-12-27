import { Worker } from "bullmq";
import AdminNotification from "../AdminModels/AdminNotificationModel";
import IncompleteOrders from "../AdminModels/IncompleteOrderModel";
import { loadGeminiKey } from "../assistant/geminiKey";
import "../Models/ProductsModel";
import { emailStaff } from "../messenger/alerts";
import { DRAFT_PREFIX, settleTotal } from "../messenger/orderDraft";
import { alertEmails, callTeam, conversationLink, isAiOn, pingInbox, sendAndStoreText } from "../messenger/queue";
import { historyFor } from "../messenger/store";
import { createAdminNotification } from "../Utils/AdminNotifications";
import { bullRedisConnection } from "../workers/redisConnection";
import { CallEngineError, placeCall } from "./engine";
import { makeOrder } from "./makeOrder";
import { callAboutPlacedOrder, recordOrderCall, recoverOrderCall } from "./orderCalls";
import { addJob, autoCallLimit, CallJob, LIMIT_REACHED, planCheck, QUEUE, startOfToday } from "./plan";
import { ACTIVE_STATUSES, fingerprintOf, isMissed, mayConfirmInChat, NOT_SENT, spokenItems, waitForHours, whyNotCall } from "./rules";
import { callSettings, loadEngineKey } from "./settings";

/** The customer is not asked about the address more often than this. */
const ASK_AGAIN_MS = 6 * 60 * 60 * 1000;
const failed = async (draft: any, reason: string) => {
  await IncompleteOrders.updateOne(
    { _id: draft._id },
    { $set: { "confirmationCall.status": "FAILED", "confirmationCall.reason": reason } },
    { timestamps: false },
  );
  const next = await askInChat(draft, "FAILED");
  await tellPanel(draft, "Confirmation call failed", `${draft.name} (${draft.phoneNumber}): ${reason.replace(/\.$/, "")}.${next}`, "warning");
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

/** Writes to the customer as the AI, in the letters they use. False when Messenger refuses, as after 24 hours. */
const writeTo = async (draft: any, words: { text: string; latin: string }): Promise<boolean> => {
  const conversationId = conversationOf(draft);
  const last = (await historyFor(conversationId)).filter((m) => m.role === "user").pop()?.content ?? "";
  const latin = /[a-z]/i.test(last) && !/[\u0980-\u09ff]/.test(last);
  return sendAndStoreText(conversationId, latin ? words.latin : words.text, { from: "ai" }).then(
    () => true,
    () => false,
  );
};

/**
 * After a call that brought no answer: asks the customer to confirm in Messenger, once for each order.
 * Returns what staff should know, starting with a space.
 */
const askInChat = async (draft: any, status: string): Promise<string> => {
  if (draft.status !== "Pending" || !(await isAiOn(conversationOf(draft)))) return "";
  const order = fingerprintOf(draft);
  if (draft.chatAskedFor === order) return " They were asked before to confirm in Messenger.";
  const total = Number(draft.totalAmount);
  const why = isMissed(status)
    ? { text: "আপনার অর্ডারটি কনফার্ম করতে কল দিয়েছিলাম, কিন্তু আপনাকে পাইনি।", latin: "Apnar order ta confirm korte call diyechilam, kintu apnake pai nai." }
    : { text: "আপনার অর্ডারটি শুধু কনফার্ম করা বাকি।", latin: "Apnar order ta shudhu confirm kora baki." };
  const sent = await writeTo(draft, {
    text: `${why.text} ডেলিভারি চার্জসহ মোট ${total.toLocaleString("bn-BD")} টাকা। সব ঠিক থাকলে এখানে "কনফার্ম" লিখে দিন, আমরা অর্ডারটা এগিয়ে নেব।`,
    latin: `${why.latin} Delivery charge shoho mot ${total} taka. Shob thik thakle ekhane "confirm" likhe din, amra order ta egiye nebo.`,
  });
  if (!sent) return " Messenger took no message either: call them yourself.";
  await IncompleteOrders.updateOne({ _id: draft._id }, { $set: { chatAskedFor: order } }, { timestamps: false });
  return " The AI asked them to confirm in Messenger.";
};

const wasAsked = (draft: any) => Number(draft.placeAskedAt ?? 0) > Date.now() - ASK_AGAIN_MS;
const markAsked = (draft: any) =>
  IncompleteOrders.updateOne({ _id: draft._id }, { $set: { placeAskedAt: new Date() } }, { timestamps: false });

const askForAddress = async (draft: any): Promise<string> => {
  if (wasAsked(draft)) return "The customer was asked for the delivery address, and has not answered yet.";
  const sent = await writeTo(draft, {
    text: "আপনার অর্ডারটি সেভ করা আছে, শুধু ডেলিভারির ঠিকানা বাকি। বাসা, রোড, এলাকা আর জেলার নামসহ পুরো ঠিকানাটা লিখে দিন, তাহলেই অর্ডারটা এগিয়ে নিচ্ছি।",
    latin: "Apnar order ta save kora ache, shudhu delivery-r thikana baki. Basha, road, elaka ar jela-r naam shoho puro thikana ta likhe din, tahole-i order ta egiye nicchi.",
  });
  if (!sent) return "The delivery address is missing, and Messenger did not take a message to ask. Call the customer yourself.";
  await markAsked(draft);
  return "The delivery address is missing. The AI has just asked the customer in Messenger.";
};

/** Finds the delivery charge from the address and tells the customer, or asks them. Returns why there is no total. */
const workOutTotal = async (draft: any): Promise<string | null> => {
  const settled = await settleTotal(draft);
  if (!settled.known && wasAsked(draft)) return "The customer was asked whether the address is in Dhaka, and has not answered yet.";
  // If it cannot be sent, the call says the total too.
  const sent = await writeTo(draft, settled);
  if (settled.known) return null;
  if (!sent) return "The address does not show whether it is in Dhaka, and Messenger did not take a message to ask. Call the customer yourself.";
  await markAsked(draft);
  return "The address does not show whether it is in Dhaka. The AI has just asked the customer in Messenger.";
};

/** Calls now. Returns why not, or null. */
export const callAbout = async (filter: { sessionId: string } | { _id: string }, byStaff: boolean): Promise<string | null> => {
  const find = () => IncompleteOrders.findOne(filter).populate("products.productDetails", "name price discountPrice").lean();
  let draft: any = await find();
  if (!draft) return "This order is not here any more.";
  if (!String(draft.sessionId).startsWith(DRAFT_PREFIX)) return "Only Messenger orders are called from here.";
  if (draft.status === "Pending" && !draft.deliveryAddress) return askForAddress(draft);
  if (draft.status === "Pending" && !draft.totalAmount) {
    const unclear = await workOutTotal(draft);
    if (unclear) return unclear;
    draft = await find();
    if (!draft) return "This order is not here any more.";
  }
  const reason = whyNotCall(draft, byStaff);
  if (reason) return reason;
  if (!byStaff) {
    const limit = await autoCallLimit(draft._id, draft.phoneNumber, (await callSettings()).dailyLimit);
    if (limit) return limit;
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
    { $set: { confirmationCall: { ref, status: "STARTING", attempts, auto: !byStaff, fingerprint: fingerprintOf(draft), at: new Date() } } },
    { timestamps: false },
  );
  if (!claimed) return "A call to this customer is on its way already.";
  pingInbox();
  await planCheck(ref);
  try {
    await placeCall(engineKey, {
      phone: draft.phoneNumber,
      order_id: ref,
      business_name: settings.shopName,
      customer_name: draft.name,
      items: spokenItems(draft.products),
      amount_due: draft.totalAmount,
      delivery_note: settings.deliveryNote,
      agent_gender: settings.voice,
      gemini_api_key: geminiKey,
    });
    // Unless the engine has reported further already.
    await IncompleteOrders.updateOne(
      { _id: draft._id, "confirmationCall.ref": ref, "confirmationCall.status": "STARTING" },
      { $set: { "confirmationCall.status": "PENDING" } },
      { timestamps: false },
    );
    return null;
  } catch (error: any) {
    const problem = error instanceof CallEngineError ? error.message : "The call could not be placed.";
    await failed(draft, problem);
    return problem;
  }
};

/** Once a day: the orders after the limit wait for staff. */
const tellLimit = async (limit: number) => {
  const title = "Automatic calls stopped for today";
  if (await AdminNotification.exists({ title, createdAt: { $gte: startOfToday() } })) return;
  await createAdminNotification({
    type: "confirmation_call",
    severity: "warning",
    title,
    message: `The limit of ${limit} calls a day is reached. New orders are not called until tomorrow; call them yourself, or raise the limit on the Calls page.`,
    entityType: "order",
    link: "/calls",
  });
};

/** Places a call again that never left this server. */
const recover = async (ref: string) => {
  const draft: any = await IncompleteOrders.findOneAndUpdate(
    { "confirmationCall.ref": ref, "confirmationCall.status": "STARTING" },
    { $set: { "confirmationCall.status": "FAILED", "confirmationCall.reason": NOT_SENT } },
    { timestamps: false },
  ).lean();
  if (!draft) return recoverOrderCall(ref);
  const problem = await callAbout({ _id: String(draft._id) }, true);
  if (problem) await tellPanel(draft, "Confirmation call failed", `${draft.name} (${draft.phoneNumber}): ${problem}`, "warning");
};

const runJob = async (job: CallJob) => {
  if ("checkRef" in job) return recover(job.checkRef);
  const settings = await callSettings();
  const isOrder = "orderId" in job;
  if (!(isOrder ? settings.websiteEnabled : settings.enabled)) return;
  if (!isOrder) {
    const draft: any = await IncompleteOrders.findOne({ sessionId: job.sessionId }).select("updatedAt").lean();
    if (!draft || Number(draft.updatedAt) > job.updatedAt) return;
  }
  const wait = waitForHours(Date.now(), settings.fromHour, settings.toHour);
  if (wait > 0) {
    await addJob(job, wait + 1000);
    return;
  }
  const problem = isOrder ? await callAboutPlacedOrder(job.orderId, false) : await callAbout({ sessionId: job.sessionId }, false);
  if (problem === LIMIT_REACHED) await tellLimit(settings.dailyLimit);
};

/** The customer has said yes: makes the order and tells staff, in one email. Returns the order's number, or null. */
const finishOrder = async (draft: any, how: "by phone" | "in Messenger"): Promise<string | null> => {
  const made = await makeOrder(draft);
  const orderId = "orderId" in made ? made.orderId : null;
  const who = `${draft.name} (${draft.phoneNumber})`;
  const items = draft.products.map((p: any) => `${p.quantity} x ${p.productDetails?.name ?? "Deleted product"}`).join("\n");
  const title = `Order confirmed ${how}`;
  const what = "problem" in made
    ? `The order was not made: ${made.problem} Make it from Incomplete orders.`
    : `Order ${made.orderId} is ready to send.`;
  const to = await alertEmails();
  if (to.length) {
    void emailStaff(
      to,
      title,
      `${who} confirmed this order. ${what}\n\n${items}\nTotal with delivery: ${draft.totalAmount} BDT\nAddress: ${draft.deliveryAddress}`,
      orderId ? `/orders/${orderId}` : conversationLink(conversationOf(draft)),
    ).catch(() => undefined);
  }
  await tellPanel(draft, title, `${who} confirmed. ${what}`, orderId ? "info" : "warning");
  return orderId;
};

/** The customer said yes in the chat. Counts only after a call that brought no answer, or the call would mean nothing. */
export const confirmInChat = async (sessionId: string): Promise<{ content: string; isError?: boolean; orderNumber?: string }> => {
  const found: any = await IncompleteOrders.findOne({ sessionId }).lean();
  if (!found) return { content: "Nothing is saved for this customer.", isError: true };
  if (!mayConfirmInChat(found.confirmationCall?.status)) {
    return { content: "Not needed: the customer confirms in the call. Say that they will get one.", isError: true };
  }
  if (found.confirmationCall.fingerprint !== fingerprintOf(found)) {
    return { content: "The order changed since that call. Say that they will get a new call.", isError: true };
  }
  const draft: any = await IncompleteOrders.findOneAndUpdate(
    { _id: found._id, status: "Pending", "confirmationCall.ref": found.confirmationCall.ref, "confirmationCall.status": found.confirmationCall.status },
    { $set: { "confirmationCall.status": "CONFIRMED_CHAT", "confirmationCall.reason": "" } },
    { timestamps: false, new: true },
  )
    .populate("products.productDetails", "name discountPrice isAvailable")
    .lean();
  if (!draft) return { content: "This order cannot be confirmed here any more. Call tell_team.", isError: true };
  const orderId = await finishOrder(draft, "in Messenger");
  return {
    ...(orderId ? { orderNumber: orderId } : {}),
    content: `Confirmed. Thank the customer${orderId ? ` and give them the order number ${orderId}` : " and say that our team is processing the order"}. Do not promise a delivery date.`,
  };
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
    .populate("products.productDetails", "name discountPrice isAvailable")
    .lean();
  if (!draft) return recordOrderCall(ref, status, reason);
  pingInbox();
  if (ACTIVE_STATUSES.includes(status)) return;

  const who = `${draft.name} (${draft.phoneNumber})`;
  if (status === "CONFIRMED") {
    const orderId = await finishOrder(draft, "by phone");
    if (orderId) {
      await writeTo(draft, {
        text: `ধন্যবাদ! আপনার অর্ডারটি কনফার্ম হয়েছে। অর্ডার নম্বর ${orderId}।`,
        latin: `Dhonnobad! Apnar order ta confirm hoyeche. Order number ${orderId}.`,
      });
    }
    return;
  }
  if (status === "HOLD") {
    // Emails too, like every customer who needs a person.
    await callTeam(conversationOf(draft), "A customer asked for a person in the call", `Call ${draft.phoneNumber} about the order`);
    return;
  }
  if (status === "CANCELLED") return tellPanel(draft, "Order cancelled by phone", `${who} pressed 2.`, "warning");
  const next = mayConfirmInChat(status) ? await askInChat(draft, status) : "";
  if (status === "FAILED") return tellPanel(draft, "Confirmation call failed", `${who}: ${reason || "no reason given"}.${next}`, "warning");
  return tellPanel(draft, "No answer to the confirmation call", `${who} did not answer or chose nothing.${next}`, "warning");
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
