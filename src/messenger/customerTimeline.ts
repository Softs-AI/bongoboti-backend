import AdminNotification from "../AdminModels/AdminNotificationModel";
import IncompleteOrders from "../AdminModels/IncompleteOrderModel";
import MessengerActivity from "../AdminModels/MessengerActivityModel";
import MessengerConversation from "../AdminModels/MessengerConversationModel";
import MessengerMessage from "../AdminModels/MessengerMessageModel";
import Order from "../Models/OrderModel";
import { draftSessionId } from "./orderDraft";
import { buildTimeline, pageOf } from "./timeline";

const PAGE = 25;
/** Far more than one customer's chat has; the oldest go first. */
const MOST = 2000;

/** One customer's history, or null when there is no such conversation. Only orders made in this chat are in it. */
export const customerTimeline = async (id: string, before?: string) => {
  const conversation: any = await MessengerConversation.findById(id).select("createdAt orders").lean();
  if (!conversation) return null;
  const messages = (filter: object) =>
    MessengerMessage.find({ conversationId: id, ...filter }).sort({ sentAt: -1 }).limit(MOST).select("mid from text heard products replyToMid sentAt").lean();
  const [shown, answers, activities, draft, orders]: any[] = await Promise.all([
    messages({ "products.0": { $exists: true } }),
    messages({ from: "customer", replyToMid: { $exists: true } }),
    MessengerActivity.find({ conversationId: id }).sort({ at: -1 }).limit(MOST).lean(),
    IncompleteOrders.findOne({ sessionId: draftSessionId(id) }).populate("products.productDetails", "id name price discountPrice mainImageUrl").lean(),
    Order.find({ _id: { $in: conversation.orders ?? [] } })
      .select("orderId orderStatus products totalAmount trackingHistory confirmationCall createdAt")
      .sort({ createdAt: 1 })
      .lean(),
  ]);
  const notices: any[] = await AdminNotification.find({
    type: { $in: ["confirmation_call", "messenger_needs_human"] },
    $or: [
      { entityType: "conversation", entityId: id },
      { entityType: "order", entityId: { $in: orders.map((o: any) => o.orderId) } },
    ],
  })
    .select("type title message entityType entityId createdAt")
    .lean();
  const { events, summary } = buildTimeline({
    startedAt: conversation.createdAt,
    messages: [...shown, ...answers].sort((a, b) => Number(a.sentAt) - Number(b.sentAt)),
    activities,
    draft,
    orders,
    notices,
  });
  return { ...pageOf(events, before, PAGE), summary };
};
