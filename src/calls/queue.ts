import { Worker } from "bullmq";
import AdminNotification from "../AdminModels/AdminNotificationModel";
import IncompleteOrders from "../AdminModels/IncompleteOrderModel";
import { loadGeminiKey } from "../assistant/geminiKey";
import Order from "../Models/OrderModel";
import "../Models/ProductsModel";
import { noteActivity, noteCall, noteCallStatus } from "../messenger/activity";
import { emailStaff } from "../messenger/alerts";
import { DRAFT_PREFIX, settleTotal } from "../messenger/orderDraft";
import { sendOrHold } from "../messenger/held";
import { talkTime, Words } from "../messenger/orderStages";
import { alertEmails, callTeam, conversationLink, isAiOn, pingInbox } from "../messenger/queue";
import { CHECK_DETAILS, draftReceipt, RECEIPT_FIELDS, receiptOfDraft, stageReceipt } from "../messenger/receipt";
import { loadRestriction } from "../messenger/restriction";
import { loadConnection } from "../messenger/settings";
import { createAdminNotification } from "../Utils/AdminNotifications";
import { bullRedisConnection } from "../workers/redisConnection";
import { CallEngineError, placeCall } from "./engine";
import { makeOrder } from "./makeOrder";
import { callAboutPlacedOrder, recordOrderCall, recoverOrderCall } from "./orderCalls";
import { addJob, autoCallLimit, CallJob, LIMIT_REACHED, planCheck, QUEUE, startOfToday } from "./plan";
import { ACTIVE_STATUSES, fingerprintOf, isMissed, MAX_ASKED_CALLS, mayConfirmInChat, NOT_SENT, spokenItems, waitForHours, whyNotCall } from "./rules";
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

const writeTo = (draft: any, words: { text: string; latin: string }) => sendOrHold(conversationOf(draft), words);

/** A step the customer hears of only when order updates are on. Never throws: the call stands without it. */
const tellStep = async (draft: any, words: { text: string; latin: string }): Promise<void> => {
  try {
    if ((await loadConnection())?.orderUpdatesSince) await writeTo(draft, words);
  } catch (error: any) {
    console.error(`calls: customer not told (${error?.name ?? "Error"})`);
  }
};

/** Staff cancelled it in Incomplete orders. */
export const tellDraftCancelled = async (draft: any): Promise<void> => {
  if (!String(draft?.sessionId).startsWith(DRAFT_PREFIX)) return;
  void noteActivity(conversationOf(draft), { kind: "dropped" });
  await tellStep(draft, {
    text: "আপনার অর্ডারটি বাতিল করা হয়েছে। ভুল হয়ে থাকলে এখানে লিখুন।",
    latin: "Apnar order ta batil kora hoyeche. Bhul hoye thakle ekhane likhun.",
  });
};

/**
 * After a call that brought no answer: asks the customer to confirm in Messenger, once for each order.
 * Returns what staff should know, starting with a space.
 */
const askInChat = async (draft: any, status: string): Promise<string> => {
  if (draft.status !== "Pending") return "";
  const order = fingerprintOf(draft);
  const isAsked = draft.chatAskedFor === order;
  if (isAsked || !(await isAiOn(conversationOf(draft)))) {
    if (isMissed(status)) {
      await tellStep(draft, {
        text: "আপনার অর্ডারের জন্য কল দিয়েছিলাম, কিন্তু আপনাকে পাইনি। কলটা ধরলে অর্ডারটা এগিয়ে নিতে পারব। কখন ফ্রি থাকবেন লিখে দিন, তখন কল দেব।",
        latin: "Apnar order er jonno call diyechilam, kintu apnake pai nai. Call ta dhorle order ta egiye nite parbo. Kokhon free thakben likhe din, tokhon call debo.",
      });
    }
    return isAsked ? " They were asked before to confirm in Messenger." : "";
  }
  const total = Number(draft.totalAmount);
  const why = isMissed(status)
    ? { text: "আপনার অর্ডারটি কনফার্ম করতে কল দিয়েছিলাম, কিন্তু আপনাকে পাইনি।", latin: "Apnar order ta confirm korte call diyechilam, kintu apnake pai nai." }
    : { text: "আপনার অর্ডারটি শুধু কনফার্ম করা বাকি।", latin: "Apnar order ta shudhu confirm kora baki." };
  const receipt = draftReceipt(receiptOfDraft(draft, draft.products.filter((p: any) => p.productDetails).map((p: any) => ({ product: p.productDetails, quantity: p.quantity })), total));
  const sent = await writeTo(draft, {
    text: `${receipt.text}\n\n${why.text} ডেলিভারি চার্জসহ মোট ${total.toLocaleString("bn-BD")} টাকা। সব ঠিক থাকলে এখানে "কনফার্ম" লিখে দিন, আমরা অর্ডারটা এগিয়ে নেব। আর কলে কথা বলতে চাইলে কখন ফ্রি থাকবেন লিখে দিন, তখন কল দেব।`,
    latin: `${receipt.latin}\n\n${why.latin} Delivery charge shoho mot ${total} taka. Shob thik thakle ekhane "confirm" likhe din, amra order ta egiye nebo. Ar call e kotha bolte chaile kokhon free thakben likhe din, tokhon call debo.`,
  });
  if (!sent) return " Messenger took no message either: call them yourself.";
  await IncompleteOrders.updateOne({ _id: draft._id }, { $set: { chatAskedFor: order } }, { timestamps: false });
  return sent === "held" ? " Meta has paused the Page; the AI asks them in Messenger once it may." : " The AI asked them to confirm in Messenger.";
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

/** Calls now. Returns why not, or null. `asked`: the customer named this time, so it may be another call about the same order. */
export const callAbout = async (filter: { sessionId: string } | { _id: string }, byStaff: boolean, asked = false): Promise<string | null> => {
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
  const reason = whyNotCall(draft, byStaff || asked);
  if (reason) return reason;
  if (asked && (draft.confirmationCall?.attempts ?? 0) >= MAX_ASKED_CALLS) return "This customer was called several times already.";
  if (!byStaff) {
    const limit = await autoCallLimit(draft._id, draft.phoneNumber, (await callSettings()).dailyLimit);
    if (limit) return limit;
  }
  const [settings, engineKey, geminiKey] = await Promise.all([callSettings(), loadEngineKey(), loadGeminiKey()]);
  if (!settings.connected || !engineKey) return "The call engine is not connected.";
  if (!geminiKey) return "Add a Gemini key on the Integration page first.";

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
  await noteCall(conversationOf(draft), ref, !byStaff);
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
    // Of no use later.
    if (!(await loadRestriction())) void tellStep(draft, {
      text: "আপনার অর্ডারটি কনফার্ম করতে এখন কল দিচ্ছি। কলটা ধরবেন, প্লিজ।",
      latin: "Apnar order ta confirm korte ekhon call dicchi. Call ta dhorben, please.",
    });
    return null;
  } catch (error: any) {
    const problem = error instanceof CallEngineError ? error.message : "The call could not be placed.";
    await noteCallStatus(ref, "FAILED", problem);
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
    message: `The limit of ${limit} calls a day is reached. New orders are not called until tomorrow; call them yourself, or raise the limit on the Integration page.`,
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
  await noteCallStatus(ref, "FAILED", NOT_SENT);
  if (!draft) return recoverOrderCall(ref);
  const problem = await callAbout({ _id: String(draft._id) }, true);
  if (problem) await tellPanel(draft, "Confirmation call failed", `${draft.name} (${draft.phoneNumber}): ${problem}`, "warning");
};

/** The customer was promised this call, so staff hear of it when it cannot be made. */
const callAsAsked = async (job: { sessionId: string; callAt: number }, enabled: boolean) => {
  const draft: any = await IncompleteOrders.findOneAndUpdate(
    { sessionId: job.sessionId, callAt: new Date(job.callAt) },
    { $unset: { callAt: 1 } },
    { timestamps: false },
  ).lean();
  // They chose another time, or the order was settled.
  if (!draft || draft.status !== "Pending") return;
  const problem = enabled ? await callAbout({ sessionId: job.sessionId }, false, true) : "Automatic calls are off.";
  if (problem) await callTeam(conversationOf(draft), "A customer waits for the call they asked for", `Call ${draft.phoneNumber} now. ${problem}`);
};

const runJob = async (job: CallJob) => {
  if ("checkRef" in job) return recover(job.checkRef);
  const settings = await callSettings();
  if ("callAt" in job) {
    const wait = waitForHours(Date.now(), settings.fromHour, settings.toHour);
    return wait > 0 ? void (await addJob(job, wait + 1000)) : callAsAsked(job, settings.enabled);
  }
  const isOrder = "orderId" in job;
  if (!(isOrder ? settings.websiteEnabled : settings.enabled)) return;
  if (!isOrder) {
    const draft: any = await IncompleteOrders.findOne({ sessionId: job.sessionId }).select("updatedAt callAt").lean();
    // A customer who named a time is called then.
    if (!draft || Number(draft.updatedAt) > job.updatedAt || Number(draft.callAt ?? 0) > Date.now()) return;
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

/** The receipt of an order just made. Undefined when it cannot be read: the order stands without it. */
const receiptOf = async (orderId: string): Promise<Words | undefined> => {
  try {
    const order = await Order.findOne({ orderId }).select(RECEIPT_FIELDS).lean();
    return order ? stageReceipt("confirmed", order) : undefined;
  } catch (error: any) {
    console.error(`calls: receipt not made (${error?.name ?? "Error"})`);
    return undefined;
  }
};

/** The customer said yes in the chat. Counts only after a call that brought no answer, or the call would mean nothing. */
export const confirmInChat = async (sessionId: string): Promise<{ content: string; isError?: boolean; orderNumber?: string; receipt?: Words }> => {
  const found: any = await IncompleteOrders.findOne({ sessionId }).lean();
  if (!found) return { content: "Nothing waits to be confirmed. If the line about their order has an order number, it is placed already: only thank them in a few words, and promise nothing. Otherwise nothing is saved for this customer.", isError: true };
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
    .populate("products.productDetails", "name price discountPrice isAvailable")
    .lean();
  if (!draft) return { content: "This order cannot be confirmed here any more. Call tell_team.", isError: true };
  const orderId = await finishOrder(draft, "in Messenger");
  const receipt = orderId ? await receiptOf(orderId) : undefined;
  return {
    ...(orderId ? { orderNumber: orderId } : {}),
    ...(receipt ? { receipt } : {}),
    content: `Confirmed. Thank the customer${orderId ? ` and give them the order number ${orderId}` : " and say that our team is processing the order"}. Do not promise a delivery date.${receipt ? " The receipt of the order is sent right above your text, so repeat nothing else from it, and ask them to write here if the name, number or address in it is wrong." : ""}`,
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
    {
      $set: { "confirmationCall.status": status, "confirmationCall.reason": reason },
      ...(status === "ANSWERED" ? { $min: { "confirmationCall.answeredAt": new Date() } } : {}),
    },
    { timestamps: false, new: true },
  )
    .populate("products.productDetails", "name price discountPrice isAvailable")
    .lean();
  await noteCallStatus(ref, status, reason);
  if (!draft) return recordOrderCall(ref, status, reason);
  pingInbox();
  if (ACTIVE_STATUSES.includes(status)) return;

  const who = `${draft.name} (${draft.phoneNumber})`;
  const talked = talkTime(draft.confirmationCall.answeredAt);
  if (status === "CONFIRMED") {
    const orderId = await finishOrder(draft, "by phone");
    if (orderId) {
      const receipt = await receiptOf(orderId);
      await writeTo(draft, {
        text: `${receipt ? `${receipt.text}\n\n` : ""}ধন্যবাদ! আপনার অর্ডার ${orderId} কনফার্ম হয়েছে। এখন প্যাকেট করার প্রস্তুতি চলছে।${talked.text}${receipt ? `\n\n${CHECK_DETAILS.text}` : ""}`,
        latin: `${receipt ? `${receipt.latin}\n\n` : ""}Dhonnobad! Apnar order ${orderId} confirm hoyeche. Ekhon packet korar prostuti cholche.${talked.latin}${receipt ? `\n\n${CHECK_DETAILS.latin}` : ""}`,
      });
    }
    return;
  }
  if (status === "HOLD") {
    // Emails too, like every customer who needs a person.
    await callTeam(conversationOf(draft), "A customer asked for a person in the call", `Call ${draft.phoneNumber} about the order`);
    await tellStep(draft, {
      text: `আপনি আমাদের একজনের সাথে কথা বলতে চেয়েছেন।${talked.text} আমাদের একজন প্রতিনিধি আপনাকে কল করবেন।`,
      latin: `Apni amader ekjoner shathe kotha bolte cheyechen.${talked.latin} Amader ekjon protinidhi apnake call korben.`,
    });
    return;
  }
  if (status === "CANCELLED") {
    await tellStep(draft, {
      text: `কলে আপনি অর্ডারটি বাতিল করেছেন।${talked.text} ভুল হয়ে থাকলে এখানে লিখুন।`,
      latin: `Call e apni order ta batil korechen.${talked.latin} Bhul hoye thakle ekhane likhun.`,
    });
    return tellPanel(draft, "Order cancelled by phone", `${who} pressed 2.`, "warning");
  }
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
