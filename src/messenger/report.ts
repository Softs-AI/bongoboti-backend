import AdminNotification from "../AdminModels/AdminNotificationModel";
import IncompleteOrders from "../AdminModels/IncompleteOrderModel";
import MessengerConversation from "../AdminModels/MessengerConversationModel";
import MessengerMessage from "../AdminModels/MessengerMessageModel";
import { AI_ORDER_SOURCE } from "../calls/makeOrder";
import Order from "../Models/OrderModel";
import { DRAFT_PREFIX } from "./orderDraft";
import { callResults, performance } from "./performance";
import { caseReport } from "./cases";
import { decisionReport } from "./decisions";
import { conductReport } from "./reviews";

const LOST = ["Cancelled", "Duplicate Order", "Refunded"];
/** Read before the period too, to know who was waiting and who wrote last. */
const LOOK_BACK_MS = 7 * 24 * 60 * 60 * 1000;

/** The Messenger report: what the AI and each person did between two moments. */
export const messengerReport = async (from: Date, to: Date) => {
  const before = new Date(Number(from) - LOOK_BACK_MS);
  const calledInPeriod = { "confirmationCall.at": { $gte: from, $lt: to } };
  const [lines, notices, conversations, drafts, calledOrders, conduct, decisions, cases] = await Promise.all([
    MessengerMessage.find({ sentAt: { $gte: before, $lt: to } }).select("conversationId from adminName sentAt").sort({ sentAt: 1, _id: 1 }).lean(),
    AdminNotification.find({ type: "messenger_needs_human", createdAt: { $gte: before, $lt: to } }).select("entityId createdAt").lean(),
    // Ordering changes the conversation, so an older one has no order in the period.
    MessengerConversation.find({ "orders.0": { $exists: true }, updatedAt: { $gte: from } }).select("orders").lean(),
    IncompleteOrders.find({ sessionId: new RegExp(`^${DRAFT_PREFIX}`), ...calledInPeriod }).select("confirmationCall").lean(),
    Order.find(calledInPeriod).select("confirmationCall").lean(),
    conductReport(from, to),
    decisionReport(from, to),
    caseReport(from, to),
  ]);
  const conversationOf = new Map(conversations.flatMap((c) => c.orders.map((id) => [String(id), String(c._id)] as const)));
  const orders = await Order.find({ _id: { $in: [...conversationOf.keys()] }, createdAt: { $gte: from, $lt: to } })
    .select("createdAt createdFrom orderStatus totalAmount")
    .lean();
  const { agents, ...behaviour } = conduct;
  const report = performance(
    {
      lines,
      teamCalls: notices.map((n: any) => ({ conversationId: String(n.entityId), at: n.createdAt })),
      orders: orders.map((o: any) => ({
        conversationId: conversationOf.get(String(o._id)) ?? "",
        at: o.createdAt,
        amount: o.totalAmount ?? 0,
        byAi: o.createdFrom === AI_ORDER_SOURCE,
        cancelled: LOST.includes(o.orderStatus),
      })),
    },
    from,
    to,
  );
  return {
    ...report,
    ai: { ...report.ai, conduct: agents.get("ai") ?? null, decisions },
    people: report.people.map((person) => ({
      ...person,
      conduct: agents.get(person.kind === "page" ? "page" : `staff:${person.name}`) ?? null,
    })),
    behaviour,
    cases,
    calls: callResults([...calledOrders, ...drafts].map((d: any) => d.confirmationCall)),
  };
};
