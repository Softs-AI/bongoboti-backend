import IncompleteOrders from "../AdminModels/IncompleteOrderModel";
import MessengerCase from "../AdminModels/MessengerCaseModel";
import MessengerConversation from "../AdminModels/MessengerConversationModel";
import { AutomationRule } from "../AdminModels/AutomationModels";
import { isActive } from "../calls/rules";
import { DRAFT_PREFIX } from "../messenger/orderDraft";
import Order from "../Models/OrderModel";
import Product from "../Models/ProductsModel";
import Users from "../Models/UserModels";
import Wishlist from "../Models/WishlistModels";
import { normaliseBdPhone } from "../Utils/phoneNumber";
import type { Rule, Subject } from "./rules";

const DAY = 24 * 60 * 60 * 1000;
/** Older events than this are not looked for again. */
const LOOK_BACK_MS = 7 * DAY;
const MOST = 500;
const STOREFRONT = (process.env.STOREFRONT_URL || "https://bongoboti.com").replace(/\/+$/, "");
/** In these the chat is about buying, and the customer is not waiting for help. */
const INTERESTED = ["looking", "choosing", "price_worry"];

type Kept = Rule & { _id?: unknown; outOfStock?: string[] };

const productsOf = (lines: { name?: string }[] = []) => (lines.length > 1 ? `${lines[0]?.name ?? ""} +${lines.length - 1}` : (lines[0]?.name ?? ""));

const orderSubject = (order: any, key: string, since: Date, conversationId?: string): Subject => ({
  key,
  kind: "order",
  id: order.orderId,
  label: `${order.orderId}, ${order.name}`,
  since,
  phone: order.phoneNumber,
  userId: String(order.userId ?? ""),
  ...(conversationId ? { conversationId } : {}),
  facts: {
    name: order.name,
    order: order.orderId,
    total: String(order.totalAmount ?? ""),
    status: order.orderStatus,
    district: order.district ?? "",
    payment: order.paymentMethod ?? "",
    product: productsOf(order.products),
  },
});

const ORDER_FIELDS = "orderId name phoneNumber userId totalAmount orderStatus district paymentMethod products.name trackingHistory.time createdAt";

/** The chat an order came from, if any. */
const chatsOf = async (orders: any[]) => {
  const chats = await MessengerConversation.find({ orders: { $in: orders.map((o) => o._id) } }).select("orders").lean();
  return new Map(chats.flatMap((c) => c.orders.map((id) => [String(id), String(c._id)] as const)));
};

const findOrders = async (rule: Kept, from: Date): Promise<Subject[]> => {
  const isNew = rule.trigger === "order_new";
  const filter = isNew ? { createdAt: { $gte: from } } : { orderStatus: rule.status, updatedAt: { $gte: from } };
  const orders: any[] = await Order.find(filter).sort({ updatedAt: -1 }).limit(MOST).select(ORDER_FIELDS).lean();
  const chats = await chatsOf(orders);
  return orders.flatMap((order) => {
    // An old order that somebody only edits did not come to its status now.
    const moved = Math.max(Number(order.createdAt), ...(order.trackingHistory ?? []).map((h: any) => Number(h.time)));
    const since = isNew ? order.createdAt : new Date(moved);
    if (Number(since) < Number(from)) return [];
    return [orderSubject(order, `${order.orderId}:${isNew ? "new" : rule.status}`, since, chats.get(String(order._id)))];
  });
};

const findDrafts = async (from: Date): Promise<Subject[]> => {
  const drafts: any[] = await IncompleteOrders.find({ status: "Pending", createdAt: { $gte: from } })
    .limit(MOST)
    .populate({ path: "products.productDetails", model: "Product", select: "name price discountPrice" })
    .lean();
  return drafts.map((draft) => {
    const lines = (draft.products ?? []).filter((l: any) => l.productDetails);
    const worth = lines.reduce((sum: number, l: any) => sum + (l.productDetails.discountPrice || l.productDetails.price || 0) * l.quantity, 0);
    const chat = String(draft.sessionId).startsWith(DRAFT_PREFIX) ? String(draft.sessionId).slice(DRAFT_PREFIX.length) : "";
    return {
      key: `draft:${draft._id}`,
      kind: "draft" as const,
      id: String(draft._id),
      label: draft.name || draft.phoneNumber,
      since: draft.updatedAt,
      phone: draft.phoneNumber,
      ...(chat ? { conversationId: chat } : {}),
      facts: { name: draft.name, total: String(draft.totalAmount || worth || ""), product: productsOf(lines.map((l: any) => l.productDetails)) },
    };
  });
};

const quietFilter = {
  needsHuman: false,
  aiOn: true,
  "memory.stage": { $in: INTERESTED },
  "memory.mood": { $nin: ["frustrated", "angry"] },
  // Answered, so it is the customer who went quiet.
  $expr: { $gte: ["$answeredUpTo", "$lastCustomerMessageAt"] },
};

const findQuietChats = async (from: Date): Promise<Subject[]> => {
  const since = new Date(Math.max(Number(from), Date.now() - DAY));
  const chats = await MessengerConversation.find({ ...quietFilter, lastCustomerMessageAt: { $gte: since }, $or: [{ orderedAt: null }, { orderedAt: { $lt: new Date(Date.now() - LOOK_BACK_MS) } }] })
    .limit(MOST)
    .select("name lastCustomerMessageAt")
    .lean();
  const drafts = new Set(await IncompleteOrders.distinct("sessionId", { sessionId: { $in: chats.map((c) => DRAFT_PREFIX + c._id) } }));
  return chats
    .filter((c) => !drafts.has(DRAFT_PREFIX + c._id))
    .map((c) => ({
      key: `chat:${c._id}:${Number(c.lastCustomerMessageAt)}`,
      kind: "conversation",
      id: String(c._id),
      label: c.name || "Messenger customer",
      since: c.lastCustomerMessageAt!,
      conversationId: String(c._id),
      facts: { name: c.name },
    }));
};

const findCases = async (from: Date): Promise<Subject[]> => {
  const cases = await MessengerCase.find({ open: true, openedAt: { $gte: from } }).limit(MOST).lean();
  const names = new Map((await MessengerConversation.find({ _id: { $in: cases.map((c) => c.conversationId) } }).select("name").lean()).map((c) => [String(c._id), c.name]));
  return cases.map((c) => ({
    key: `case:${c._id}`,
    kind: "conversation",
    id: String(c.conversationId),
    label: names.get(String(c.conversationId)) || "Messenger customer",
    since: c.openedAt,
    conversationId: String(c.conversationId),
    facts: { name: names.get(String(c.conversationId)) || "A Messenger customer", reason: c.reason },
  }));
};

const findLowStock = async (rule: Kept): Promise<Subject[]> => {
  const products: any[] = await Product.find({ isAvailable: true, availableQuantity: { $lte: rule.threshold } }).limit(MOST).select("id name availableQuantity").lean();
  // Again after a week, if nobody filled it up.
  const week = Math.floor(Date.now() / LOOK_BACK_MS);
  return products.map((p) => ({
    key: `low:${p.id}:${week}`,
    kind: "product",
    id: p.id,
    label: p.name,
    since: new Date(),
    facts: { product: p.name, total: String(Math.max(0, p.availableQuantity ?? 0)) },
  }));
};

/** Compares with the last look. `remember` saves this one, once the runs are saved. */
const findBackInStock = async (rule: Kept): Promise<{ subjects: Subject[]; remember: () => Promise<unknown> }> => {
  const out: string[] = (await Product.find({ isAvailable: false }).select("_id").lean()).map((p: any) => String(p._id));
  const remember = async () => void (await AutomationRule.updateOne({ _id: rule._id }, { $set: { outOfStock: out } }, { timestamps: false }));
  const isOut = new Set(out);
  const back = (rule.outOfStock ?? []).filter((id) => !isOut.has(id));
  if (!back.length) return { subjects: [], remember };
  const products: any[] = await Product.find({ _id: { $in: back }, isAvailable: true }).select("id name slug").lean();
  const day = Math.floor(Date.now() / DAY);
  const of = (p: any): Subject => ({
    key: `back:${p.id}:${day}`,
    kind: "product",
    id: p.id,
    label: p.name,
    since: new Date(),
    facts: { product: p.name, link: `${STOREFRONT}/product/${p.slug}` },
  });
  if (rule.action === "notify") return { subjects: products.map(of), remember };
  const wishes: any[] = await Wishlist.find({ productId: { $in: products.map((p) => p._id) } }).limit(MOST).lean();
  const users = new Map(
    (await Users.find({ _id: { $in: wishes.map((w) => w.userId) }, isSuspended: { $ne: true } }).select("name mobileNumber").lean()).map((u: any) => [String(u._id), u]),
  );
  const subjects = wishes.flatMap((wish) => {
    const user: any = users.get(String(wish.userId));
    const product = products.find((p) => String(p._id) === String(wish.productId));
    if (!user?.mobileNumber || !product) return [];
    const subject = of(product);
    return [{ ...subject, key: `${subject.key}:${user._id}`, label: `${user.name}, ${product.name}`, phone: user.mobileNumber, userId: String(user._id), facts: { ...subject.facts, name: user.name } }];
  });
  return { subjects, remember };
};

const nothing = async () => undefined;

/** Everything the rule may apply to since `from`. */
export const findSubjects = async (rule: Kept, from: Date): Promise<{ subjects: Subject[]; remember: () => Promise<unknown> }> => {
  const start = new Date(Math.max(Number(from), Date.now() - LOOK_BACK_MS));
  switch (rule.trigger) {
    case "order_new":
    case "order_status":
      return { subjects: await findOrders(rule, start), remember: nothing };
    case "draft_left":
      return { subjects: await findDrafts(start), remember: nothing };
    case "chat_quiet":
      return { subjects: await findQuietChats(start), remember: nothing };
    case "case_waiting":
      return { subjects: await findCases(start), remember: nothing };
    case "low_stock":
      return { subjects: await findLowStock(rule), remember: nothing };
    case "back_in_stock":
      return findBackInStock(rule);
  }
};

/** Looks again right before acting: "" when it still holds, else why not. */
export const whyNot = async (rule: Rule, subject: Subject): Promise<string> => {
  switch (rule.trigger) {
    case "order_new": {
      const order: any = await Order.findOne({ orderId: subject.id }).select("orderStatus").lean();
      return !order ? "The order is gone." : order.orderStatus === "Cancelled" ? "The order was cancelled." : "";
    }
    case "order_status": {
      const order: any = await Order.findOne({ orderId: subject.id }).select("orderStatus").lean();
      return order?.orderStatus === rule.status ? "" : "The order has another status now.";
    }
    case "draft_left": {
      const draft: any = await IncompleteOrders.findById(subject.id).lean();
      if (!draft || draft.status !== "Pending") return "The draft is settled.";
      if (Number(draft.updatedAt) > Number(subject.since)) return "The customer went on with it.";
      if (isActive(draft.confirmationCall) || Number(draft.callAt ?? 0) > Date.now()) return "They are being called about it.";
      const phone = normaliseBdPhone(draft.phoneNumber).slice(-10);
      return phone && (await Order.exists({ phoneNumber: { $regex: `${phone}$` }, createdAt: { $gte: draft.createdAt } })) ? "They ordered meanwhile." : "";
    }
    case "chat_quiet": {
      const chat = await MessengerConversation.findOne({ _id: subject.id, ...quietFilter }).select("lastCustomerMessageAt orderedAt aiPausedUntil").lean();
      if (!chat || Number(chat.lastCustomerMessageAt) !== Number(new Date(subject.since))) return "The chat went on.";
      if (Number(chat.aiPausedUntil ?? 0) > Date.now() || Number(chat.orderedAt ?? 0) > Number(new Date(subject.since))) return "Staff or an order took over.";
      return (await IncompleteOrders.exists({ sessionId: DRAFT_PREFIX + subject.id })) ? "They are ordering." : "";
    }
    case "case_waiting":
      return (await MessengerCase.exists({ _id: subject.key.split(":")[1], open: true })) ? "" : "Somebody settled it.";
    case "low_stock":
      return (await Product.exists({ id: subject.id, isAvailable: true, availableQuantity: { $lte: rule.threshold } })) ? "" : "There is enough stock again.";
    case "back_in_stock":
      return (await Product.exists({ id: subject.id, isAvailable: true })) ? "" : "It is out of stock again.";
  }
};
