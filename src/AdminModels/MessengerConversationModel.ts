import mongoose, { Document, Schema } from "mongoose";

/** One customer writing to the Page. The inbox list reads only this. */
export interface MessengerConversationDocument extends Document {
  pageId: string;
  /** Meta's id for this customer on this Page. */
  psid: string;
  name: string;
  aiOn: boolean;
  /** Staff wrote themselves, so the AI keeps out until then. */
  aiPausedUntil?: Date;
  needsHuman: boolean;
  humanReason: string;
  /** When staff were last emailed about this customer. */
  alertedAt?: Date;
  unreadCount: number;
  lastText: string;
  lastMessageAt: Date;
  /** Replies are possible for 24 hours after this. */
  lastCustomerMessageAt?: Date;
  /** When the customer last had the chat open. Everything sent before is seen. */
  customerReadAt?: Date;
  /** Customer messages up to this moment have been dealt with. */
  answeredUpTo?: Date;
  /** When a draft from here last became an order. */
  orderedAt?: Date;
  /** The orders made from this customer's drafts. The AI may name only these. */
  orders: mongoose.Types.ObjectId[];
}

const MessengerConversationSchema = new Schema<MessengerConversationDocument>(
  {
    pageId: { type: String, required: true },
    psid: { type: String, required: true },
    name: { type: String, default: "" },
    aiOn: { type: Boolean, default: true },
    aiPausedUntil: { type: Date },
    needsHuman: { type: Boolean, default: false },
    humanReason: { type: String, default: "" },
    alertedAt: { type: Date },
    unreadCount: { type: Number, default: 0 },
    lastText: { type: String, default: "" },
    lastMessageAt: { type: Date, default: Date.now },
    lastCustomerMessageAt: { type: Date },
    customerReadAt: { type: Date },
    answeredUpTo: { type: Date },
    orderedAt: { type: Date },
    orders: [{ type: Schema.Types.ObjectId, ref: "Order" }],
  },
  { timestamps: true },
);
MessengerConversationSchema.index({ pageId: 1, psid: 1 }, { unique: true });
MessengerConversationSchema.index({ lastMessageAt: -1 });

export default mongoose.model<MessengerConversationDocument>("MessengerConversation", MessengerConversationSchema);
