import mongoose, { Document, Schema } from "mongoose";

/** One customer writing to the Page. The inbox list reads only this. */
export interface MessengerConversationDocument extends Document {
  pageId: string;
  /** Meta's id for this customer on this Page. */
  psid: string;
  name: string;
  aiOn: boolean;
  needsHuman: boolean;
  humanReason: string;
  unreadCount: number;
  lastText: string;
  lastMessageAt: Date;
  /** Replies are possible for 24 hours after this. */
  lastCustomerMessageAt?: Date;
  /** Customer messages up to this moment have been dealt with. */
  answeredUpTo?: Date;
  /** When an admin last turned a draft from here into an order. */
  orderedAt?: Date;
}

const MessengerConversationSchema = new Schema<MessengerConversationDocument>(
  {
    pageId: { type: String, required: true },
    psid: { type: String, required: true },
    name: { type: String, default: "" },
    aiOn: { type: Boolean, default: true },
    needsHuman: { type: Boolean, default: false },
    humanReason: { type: String, default: "" },
    unreadCount: { type: Number, default: 0 },
    lastText: { type: String, default: "" },
    lastMessageAt: { type: Date, default: Date.now },
    lastCustomerMessageAt: { type: Date },
    answeredUpTo: { type: Date },
    orderedAt: { type: Date },
  },
  { timestamps: true },
);
MessengerConversationSchema.index({ pageId: 1, psid: 1 }, { unique: true });
MessengerConversationSchema.index({ lastMessageAt: -1 });

export default mongoose.model<MessengerConversationDocument>("MessengerConversation", MessengerConversationSchema);
