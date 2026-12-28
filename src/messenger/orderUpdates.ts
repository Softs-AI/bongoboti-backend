import MessengerConversation from "../AdminModels/MessengerConversationModel";
import Order from "../Models/OrderModel";
import { AI_ORDER_SOURCE } from "../calls/makeOrder";
import { canReply, canStaffReply } from "./events";
import { sendHeld } from "./held";
import { createTemplate, MetaApiError } from "./metaApi";
import { isNews, Stage, STAGES, stageOf, templateFor, wordsFor } from "./orderStages";
import { inTheirLetters, notify, pingInbox, sendAndStoreTemplate, sendAndStoreText } from "./queue";
import { RECEIPT_FIELDS, stageMessage } from "./receipt";
import { claimTry, isRestriction } from "./restriction";
import { loadConnection, saveConnection } from "./settings";

/**
 * Tells customers in Messenger how their order moves. The status changes in many
 * places (staff, couriers, POS), so the orders are looked at instead of each place.
 */

const EVERY_MS = 60 * 1000;
/** Staff may correct a wrong click before the customer hears of it. */
const SETTLE_MS = 60 * 1000;
const LOOK_BACK_MS = 60 * 24 * 60 * 60 * 1000;

const FIELDS = `${RECEIPT_FIELDS} orderStatus trackingHistory bookedCourier courierTracking courierTrackingUrl createdFrom createdAt updatedAt messengerUpdates`;

const setTold = (order: any, change: object, filter: object = {}) =>
  Order.updateOne({ _id: order._id, ...filter }, change, { timestamps: false });

/** Orders from before the updates were turned on start silently, where they are. */
const startTold = async (order: any, since: Date): Promise<string[]> => {
  const stage = stageOf(order);
  const isNew = Number(order.createdAt) > Number(since);
  // The AI has told the customer about its own order already.
  const told = isNew ? (order.createdFrom === AI_ORDER_SOURCE ? ["confirmed"] : []) : stage ? [stage] : [];
  await setTold(order, { $set: { messengerUpdates: { since, told } } });
  return told;
};

const tellOne = async (conversation: any, order: any, since: Date, templates: string[]) => {
  const saved = order.messengerUpdates;
  const told: string[] = Number(saved?.since) === Number(since) ? (saved.told ?? []) : await startTold(order, since);
  const stage = stageOf(order);
  if (!stage || !isNews(stage, told) || Date.now() - Number(order.updatedAt) < SETTLE_MS) return;
  // While Meta stops the Page, one message at a time may try whether it still does.
  if (!(await claimTry())) return;
  // Claimed first, so two servers cannot both tell it.
  const { modifiedCount } = await setTold(
    order,
    { $addToSet: { "messengerUpdates.told": stage } },
    { "messengerUpdates.since": since, "messengerUpdates.told": { $ne: stage } },
  );
  if (!modifiedCount) return;

  const id = String(conversation._id);
  const write = () => inTheirLetters(id, stageMessage(stage, order, told, wordsFor(stage, order)));
  try {
    if (canReply(conversation.lastCustomerMessageAt, new Date())) {
      await sendAndStoreText(id, await write(), { from: "ai" });
      // An older one would only confuse now.
      await MessengerConversation.updateOne({ _id: id }, { $unset: { lateUpdate: 1 } }, { timestamps: false });
    } else if (templates.includes(templateFor(stage).name)) {
      const template = templateFor(stage);
      await sendAndStoreTemplate(id, template, order.orderId);
    } else if (canStaffReply(conversation.lastCustomerMessageAt, new Date())) {
      await MessengerConversation.updateOne({ _id: id }, { $set: { lateUpdate: { text: await write(), at: new Date() } } }, { timestamps: false });
      await notify(id, "messenger_order_update", "Order update ready to send", `${conversation.name || "Messenger customer"}: order ${order.orderId} has moved on. Open the chat and send the update.`, false);
      pingInbox();
    }
  } catch (error: any) {
    console.error(`messenger: order update not sent (${error?.name ?? "Error"} ${error?.code ?? ""})`);
    // Told later, once Meta lets the Page write again.
    if (isRestriction(error)) await setTold(order, { $pull: { "messengerUpdates.told": stage } });
  }
};

let busy = false;
export const tellAll = async () => {
  if (busy) return;
  busy = true;
  try {
    const connection = await loadConnection();
    const since = connection?.orderUpdatesSince;
    if (!connection) return;
    await sendHeld();
    if (!since) return;
    const conversations = await MessengerConversation.find({
      pageId: connection.pageId,
      "orders.0": { $exists: true },
      orderedAt: { $gt: new Date(Date.now() - LOOK_BACK_MS) },
    })
      .select("name orders lastCustomerMessageAt")
      .lean();
    const orders: any[] = await Order.find({ _id: { $in: conversations.flatMap((c) => c.orders) } }).select(FIELDS).lean();
    const byId = new Map(orders.map((order) => [String(order._id), order]));
    for (const conversation of conversations) {
      for (const orderId of conversation.orders) {
        const order = byId.get(String(orderId));
        if (order) await tellOne(conversation, order, since, connection.orderTemplates);
      }
    }
  } catch (error: any) {
    console.error(`messenger: order updates stopped (${error?.name ?? "Error"})`);
  } finally {
    busy = false;
  }
};

export const startOrderUpdates = () => {
  setInterval(() => void tellAll(), EVERY_MS).unref();
};

/** A member of staff sends the update that waits. False when there is none, or somebody else was faster. */
export const sendLateUpdate = async (conversationId: string, adminName: string): Promise<boolean> => {
  const taken: any = await MessengerConversation.findOneAndUpdate(
    { _id: conversationId, lateUpdate: { $ne: null } },
    { $unset: { lateUpdate: 1 } },
    { timestamps: false },
  ).lean();
  if (!taken) return false;
  try {
    await sendAndStoreText(conversationId, taken.lateUpdate.text, { from: "admin", adminName });
  } catch (error) {
    // Unless a newer one came meanwhile.
    await MessengerConversation.updateOne({ _id: conversationId, lateUpdate: null }, { $set: { lateUpdate: taken.lateUpdate } }, { timestamps: false });
    throw error;
  }
  return true;
};

/** Has Meta approve the wording for messages after 24 hours. Those made before are kept. */
export const createOrderTemplates = async (updatedBy: unknown): Promise<{ missing: number; problem?: string }> => {
  const connection = await loadConnection();
  if (!connection) return { missing: STAGES.length, problem: "The Page is not connected." };
  const made = [...connection.orderTemplates];
  let problem: string | undefined;
  for (const template of STAGES.map((stage: Stage) => templateFor(stage))) {
    if (made.includes(template.name)) continue;
    try {
      const status = await createTemplate(connection, template);
      if (status === "REJECTED") problem = "Meta did not accept the wording of a message.";
      else made.push(template.name);
    } catch (error: any) {
      problem = error instanceof MetaApiError ? error.message : "Meta did not answer.";
      // The next one would fail the same way.
      break;
    }
  }
  await saveConnection({ orderTemplates: made }, updatedBy);
  return { missing: STAGES.filter((s) => !made.includes(templateFor(s).name)).length, ...(problem ? { problem } : {}) };
};
