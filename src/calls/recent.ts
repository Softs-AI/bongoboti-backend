import IncompleteOrders from "../AdminModels/IncompleteOrderModel";
import Order from "../Models/OrderModel";
import { DRAFT_PREFIX } from "../messenger/orderDraft";
import { isActive, isMissed } from "./rules";

const LIST = 50;
const FIELDS = "name phoneNumber totalAmount confirmationCall";

/** The last call about each order and draft, newest first, and what came of the calls of the last 7 days. */
export const recentCalls = async () => {
  const week = { "confirmationCall.at": { $gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) } };
  const called = { "confirmationCall.at": { $exists: true } };
  const newest = { "confirmationCall.at": -1 } as const;
  const [orders, drafts, orderCalls, draftCalls]: any[][] = await Promise.all([
    Order.find(called).sort(newest).limit(LIST).select(`${FIELDS} orderId orderStatus orderType`).lean(),
    IncompleteOrders.find(called).sort(newest).limit(LIST).select(`${FIELDS} sessionId status`).lean(),
    Order.find(week).select("confirmationCall").lean(),
    IncompleteOrders.find(week).select("confirmationCall").lean(),
  ]);
  const row = (o: any) => ({
    _id: String(o._id),
    name: o.name ?? "",
    phoneNumber: o.phoneNumber,
    totalAmount: o.totalAmount,
    confirmationCall: o.confirmationCall,
  });
  const calls = [
    ...orders.map((o) => ({ ...row(o), orderId: o.orderId, isPending: o.orderStatus === "Pending" && o.confirmationCall.status !== "CONFIRMED" })),
    ...drafts.map((d) => ({ ...row(d), conversationId: String(d.sessionId ?? "").slice(DRAFT_PREFIX.length), isPending: d.status === "Pending" })),
  ];
  calls.sort((a, b) => Number(b.confirmationCall.at) - Number(a.confirmationCall.at));
  return { summary: summarize([...orderCalls, ...draftCalls].map((o) => o.confirmationCall)), calls: calls.slice(0, LIST) };
};

export const summarize = (calls: any[], now = Date.now()) => {
  const count = (is: (call: any) => boolean) => calls.filter(is).length;
  return {
    called: calls.length,
    confirmed: count((c) => c.status === "CONFIRMED"),
    cancelled: count((c) => c.status === "CANCELLED"),
    askedForPerson: count((c) => c.status === "HOLD"),
    missed: count((c) => isMissed(c.status) || c.status === "CONFIRMED_CHAT"),
    failed: count((c) => c.status === "FAILED"),
    active: count((c) => isActive(c, now)),
  };
};
