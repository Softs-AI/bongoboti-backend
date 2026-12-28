import mongoose from "mongoose";
import IncompleteOrders from "../AdminModels/IncompleteOrderModel";
import MessengerConversation from "../AdminModels/MessengerConversationModel";
import Order from "../Models/OrderModel";
import { draftSessionId } from "./orderDraft";

export type OrderGroup = "pending" | "progress" | "delivered" | "lost";

const DELIVERED = ["Delivered", "Completed"];
const LOST = ["Cancelled", "Delivery Failed", "Return", "Paid Return", "Refund Request", "Refund Request Accepted", "Refunded"];

/** A status that is not known here, such as a new one from the POS, is still on its way. */
export const groupOf = (status?: string): OrderGroup =>
  status === "Pending" ? "pending" : DELIVERED.includes(status ?? "") ? "delivered" : LOST.includes(status ?? "") ? "lost" : "progress";

export const isOpen = (status?: string) => ["pending", "progress"].includes(groupOf(status));

/** What the AI read in the chat: they are close to an order. */
const CLOSE_TO_ORDER = ["choosing", "ordering"];
const FRESH_MS = 7 * 24 * 60 * 60 * 1000;

export interface ChatForState {
  stage?: string;
  lastCustomerMessageAt?: Date;
  hasDraft: boolean;
}

/** About to order: the chat says so lately, and nothing is ordered or half ordered yet. */
export const isLikely = (chat: ChatForState, statuses: string[], now = Date.now()): boolean =>
  !chat.hasDraft &&
  CLOSE_TO_ORDER.includes(chat.stage ?? "") &&
  now - Number(chat.lastCustomerMessageAt ?? 0) < FRESH_MS &&
  !statuses.some(isOpen);

export const countOrders = (orders: { orderStatus?: string; totalAmount?: number }[]) => {
  const counts = { total: orders.length, pending: 0, progress: 0, delivered: 0, lost: 0, openAmount: 0, deliveredAmount: 0 };
  for (const order of orders) {
    const group = groupOf(order.orderStatus);
    counts[group]++;
    if (group === "delivered") counts.deliveredAmount += order.totalAmount ?? 0;
    if (isOpen(order.orderStatus)) counts.openAmount += order.totalAmount ?? 0;
  }
  return counts;
};

/** For the rows of the inbox: the newest order of each chat, and whether another is about to come. */
export const orderStates = async (chats: { _id: unknown; orders?: unknown[]; hasDraft: boolean; memory?: { stage?: string }; lastCustomerMessageAt?: Date }[]) => {
  const ids = chats.flatMap((c) => c.orders ?? []);
  const orders: any[] = ids.length ? await Order.find({ _id: { $in: ids } }).select("orderStatus createdAt").sort({ createdAt: -1 }).lean() : [];
  return new Map(
    chats.map((chat) => {
      const own = new Set((chat.orders ?? []).map(String));
      const statuses: string[] = orders.filter((o) => own.has(String(o._id))).map((o) => o.orderStatus);
      const chatState = { stage: chat.memory?.stage, lastCustomerMessageAt: chat.lastCustomerMessageAt, hasDraft: chat.hasDraft };
      return [String(chat._id), { count: statuses.length, lastStatus: statuses[0] ?? "", likely: isLikely(chatState, statuses) }] as const;
    }),
  );
};

/** Ids of the chats whose order stands so, for the filter of the inbox. */
export const chatsWith = async (wanted: "pending" | "progress" | "likely", draftIds: string[]): Promise<mongoose.Types.ObjectId[]> => {
  const chats: any[] = await MessengerConversation.find(
    wanted === "likely"
      ? { "memory.stage": { $in: CLOSE_TO_ORDER }, lastCustomerMessageAt: { $gte: new Date(Date.now() - FRESH_MS) }, _id: { $nin: draftIds } }
      : { "orders.0": { $exists: true } },
  )
    .select("orders")
    .lean();
  const orders: any[] = await Order.find({ _id: { $in: chats.flatMap((c) => c.orders ?? []) } }).select("orderStatus").lean();
  const statusOf = new Map(orders.map((o) => [String(o._id), o.orderStatus as string]));
  const statuses = (chat: any): string[] => (chat.orders ?? []).filter((id: unknown) => statusOf.has(String(id))).map((id: unknown) => statusOf.get(String(id))!);
  return chats
    .filter((chat) => (wanted === "likely" ? !statuses(chat).some(isOpen) : statuses(chat).some((status) => groupOf(status) === wanted)))
    .map((chat) => chat._id);
};

const MOST = 100;
const FIELDS = "orderId orderStatus totalAmount products.name products.quantity products.image phoneNumber userId bookedCourier courierTrackingUrl createdAt";

/**
 * All orders of one Messenger customer: those made in this chat, and those with
 * the mobile number of these. Null when there is no such conversation.
 */
export const customerOrders = async (id: string) => {
  const chat: any = await MessengerConversation.findById(id).select("orders memory.stage lastCustomerMessageAt").lean();
  if (!chat) return null;
  const [here, hasDraft]: [any[], boolean] = await Promise.all([
    Order.find({ _id: { $in: chat.orders ?? [] } }).select(FIELDS).lean(),
    IncompleteOrders.exists({ sessionId: draftSessionId(id) }).then(Boolean),
  ]);
  const phones = [...new Set(here.map((o) => o.phoneNumber).filter(Boolean))];
  const others: any[] = phones.length
    ? await Order.find({ phoneNumber: { $in: phones }, _id: { $nin: here.map((o) => o._id) } }).sort({ createdAt: -1 }).limit(MOST).select(FIELDS).lean()
    : [];
  const all = [...here.map((o) => ({ ...o, here: true })), ...others.map((o) => ({ ...o, here: false }))].sort((a, b) => Number(b.createdAt) - Number(a.createdAt));
  return {
    counts: countOrders(all),
    hasDraft,
    likely: isLikely({ stage: chat.memory?.stage, lastCustomerMessageAt: chat.lastCustomerMessageAt, hasDraft }, here.map((o) => o.orderStatus)),
    /** The customer's own page. */
    userId: String(all.find((o) => o.here && o.userId)?.userId ?? ""),
    orders: all.map((o) => ({
      orderId: o.orderId,
      status: o.orderStatus,
      group: groupOf(o.orderStatus),
      total: o.totalAmount ?? 0,
      createdAt: o.createdAt,
      here: o.here,
      courier: o.bookedCourier ?? "",
      trackingUrl: o.courierTrackingUrl ?? "",
      items: (o.products ?? []).map((p: any) => ({ name: p.name ?? "", quantity: p.quantity ?? 1, image: p.image ?? "" })),
    })),
  };
};
