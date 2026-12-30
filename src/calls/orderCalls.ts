import { loadGeminiKey } from "../assistant/geminiKey";
import { noteCallStatus, noteOrderCall } from "../messenger/activity";
import Order from "../Models/OrderModel";
import { createAdminNotification } from "../Utils/AdminNotifications";
import { normaliseBdPhone } from "../Utils/phoneNumber";
import { CallEngineError, placeCall } from "./engine";
import { addJob, autoCallLimit, planCheck, RETRY_AFTER_MS } from "./plan";
import { ACTIVE_STATUSES, isMissed, NOT_SENT, spokenItems, whyNotCallOrder } from "./rules";
import { callSettings, loadEngineKey } from "./settings";

/** Calls about placed orders. A yes confirms the order; cancelling it stays with staff. */

const tellPanel = (order: any, title: string, message: string, severity: "info" | "warning") =>
  createAdminNotification({
    type: "confirmation_call",
    severity,
    title,
    message: `${order.name} (${order.phoneNumber}), order ${order.orderId}: ${message}`,
    entityType: "order",
    entityId: order.orderId,
    entityLabel: `Order ${order.orderId}`,
    link: `/orders/${order.orderId}`,
  });

/** Calls now. Returns why not, or null. */
export const callAboutPlacedOrder = async (id: string, byStaff: boolean): Promise<string | null> => {
  const order: any = await Order.findById(id).lean();
  if (!order) return "This order is not here any more.";
  const settings = await callSettings();
  const reason = whyNotCallOrder(order, byStaff, settings.retries);
  if (reason) return reason;
  const phone = normaliseBdPhone(order.phoneNumber);
  if (!phone) return "The phone number is not a Bangladeshi mobile number.";
  if (!byStaff) {
    const limit = await autoCallLimit(order._id, phone, settings.dailyLimit);
    if (limit) return limit;
  }
  const [engineKey, geminiKey] = await Promise.all([loadEngineKey(), loadGeminiKey()]);
  if (!settings.connected || !engineKey) return "The call engine is not connected. Connect it on the Integration page.";
  if (!geminiKey) return "Add a Gemini key on the Integration page first.";

  const before = order.confirmationCall;
  const attempts = (before?.attempts ?? 0) + 1;
  const ref = `${order._id}-${attempts}`;
  // Claims the order, so two clicks cannot both call.
  const claimed = await Order.findOneAndUpdate(
    { _id: order._id, "confirmationCall.ref": before?.ref ?? { $exists: false } },
    { $set: { confirmationCall: { ref, status: "STARTING", attempts, auto: !byStaff, at: new Date() } } },
    { timestamps: false },
  );
  if (!claimed) return "A call to this customer is on its way already.";
  await noteOrderCall(order._id, ref, !byStaff);
  await planCheck(ref);
  try {
    await placeCall(engineKey, {
      phone,
      order_id: ref,
      business_name: settings.shopName,
      customer_name: order.name,
      items: spokenItems(order.products),
      amount_due: order.dueAmount,
      delivery_note: settings.deliveryNote,
      agent_gender: settings.voice,
      gemini_api_key: geminiKey,
    });
    // Unless the engine has reported further already.
    await Order.updateOne(
      { _id: order._id, "confirmationCall.ref": ref, "confirmationCall.status": "STARTING" },
      { $set: { "confirmationCall.status": "PENDING" } },
      { timestamps: false },
    );
    return null;
  } catch (error: any) {
    const problem = error instanceof CallEngineError ? error.message : "The call could not be placed.";
    await noteCallStatus(ref, "FAILED", problem);
    await Order.updateOne(
      { _id: order._id, "confirmationCall.ref": ref },
      { $set: { "confirmationCall.status": "FAILED", "confirmationCall.reason": problem } },
      { timestamps: false },
    );
    // Staff see it at the button; nobody watches an automatic call.
    if (!byStaff) await tellPanel(order, "Confirmation call failed", problem, "warning");
    return problem;
  }
};

/** Places a call again that never left this server. */
export const recoverOrderCall = async (ref: string): Promise<void> => {
  const order: any = await Order.findOneAndUpdate(
    { "confirmationCall.ref": ref, "confirmationCall.status": "STARTING" },
    { $set: { "confirmationCall.status": "FAILED", "confirmationCall.reason": NOT_SENT } },
    { timestamps: false },
  ).lean();
  if (!order) return;
  const problem = await callAboutPlacedOrder(String(order._id), true);
  if (problem) await tellPanel(order, "Confirmation call failed", problem, "warning");
};

/** A status from the call engine about a placed order. Repeats and late ones change nothing. */
export const recordOrderCall = async (ref: string, status: string, reason: string): Promise<void> => {
  const order: any = await Order.findOneAndUpdate(
    { "confirmationCall.ref": ref, "confirmationCall.status": { $in: ACTIVE_STATUSES } },
    { $set: { "confirmationCall.status": status, "confirmationCall.reason": reason } },
    { timestamps: false, new: true },
  ).lean();
  if (!order || ACTIVE_STATUSES.includes(status)) return;
  if (status === "CONFIRMED") {
    await Order.updateOne(
      { _id: order._id, orderStatus: "Pending" },
      { $set: { orderStatus: "Confirmed" }, $push: { trackingHistory: { time: new Date(), message: "Order Confirmed" } } },
    );
    await tellPanel(order, "Order confirmed by phone", "the customer pressed 1.", "info");
  }
  else if (status === "CANCELLED") await tellPanel(order, "Order cancelled by phone", "the customer pressed 2.", "warning");
  else if (status === "HOLD") await tellPanel(order, "A customer asked for a person in the call", "call them back.", "warning");
  else if (status === "FAILED") await tellPanel(order, "Confirmation call failed", reason || "no reason given", "warning");
  else {
    const settings = await callSettings();
    const again = isMissed(status) && order.confirmationCall.auto && settings.websiteEnabled && !whyNotCallOrder(order, false, settings.retries);
    if (again) await addJob({ orderId: String(order._id) }, RETRY_AFTER_MS).catch(() => undefined);
    await tellPanel(
      order,
      "No answer to the confirmation call",
      `they did not answer or chose nothing.${again ? " The next automatic call is in about 30 minutes." : ""}`,
      "warning",
    );
  }
};
