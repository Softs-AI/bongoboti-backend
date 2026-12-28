import mongoose, { Document, Schema } from "mongoose";
import type { Memory } from "../messenger/memory";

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
  /** Who of the staff looks after this customer. */
  assignedTo?: { id: mongoose.Types.ObjectId; name: string };
  /** Staff put it on top. */
  urgent?: boolean;
  /** No automatic follow-ups for this customer. */
  noFollowUps?: boolean;
  /** Only staff see these. The AI never reads them. */
  notes?: { _id: mongoose.Types.ObjectId; text: string; by: string; byId: mongoose.Types.ObjectId; at: Date }[];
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
  held?: { text: string; at: Date }[];
  /** The latest order update, for staff to send: 24 hours have passed, and Meta takes only a person's message. */
  lateUpdate?: { text: string; at: Date };
  /** Messages up to here were read for behaviour; see src/messenger/reviews.ts. */
  reviewedUpTo?: Date;
  /** How the customer behaves. `rating` is 0 to 100. */
  conduct?: { rating: number; messages: number; kinds: { kind: string; count: number }[] };
  /** What the AI keeps in mind of older messages; see src/messenger/memory.ts. */
  memory?: Memory;
  /** Which reply is being sent right now, so two never cross. */
  sending?: { by: string; until: Date };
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
    assignedTo: { type: new Schema({ id: Schema.Types.ObjectId, name: String }, { _id: false }), default: undefined },
    urgent: { type: Boolean },
    noFollowUps: { type: Boolean },
    notes: { type: [{ text: String, by: String, byId: Schema.Types.ObjectId, at: Date }], default: undefined },
    alertedAt: { type: Date },
    unreadCount: { type: Number, default: 0 },
    lastText: { type: String, default: "" },
    lastMessageAt: { type: Date, default: Date.now },
    lastCustomerMessageAt: { type: Date },
    customerReadAt: { type: Date },
    answeredUpTo: { type: Date },
    orderedAt: { type: Date },
    /** Messages about the order that Meta did not take yet; see src/messenger/held.ts. */
    held: { type: [{ _id: false, text: String, at: Date }], default: undefined },
    lateUpdate: { type: new Schema({ text: String, at: Date }, { _id: false }), default: undefined },
    orders: [{ type: Schema.Types.ObjectId, ref: "Order" }],
    reviewedUpTo: { type: Date },
    conduct: {
      type: new Schema({ rating: Number, messages: Number, kinds: [{ _id: false, kind: String, count: Number }] }, { _id: false }),
      default: undefined,
    },
    memory: {
      type: new Schema(
        { summary: String, facts: [{ _id: false, text: String, messageId: String, at: Date }], open: [String], stage: String, mood: String, at: Date },
        { _id: false },
      ),
      default: undefined,
    },
    sending: { type: new Schema({ by: String, until: Date }, { _id: false }), default: undefined },
  },
  { timestamps: true },
);
MessengerConversationSchema.index({ pageId: 1, psid: 1 }, { unique: true });
MessengerConversationSchema.index({ lastMessageAt: -1 });

export default mongoose.model<MessengerConversationDocument>("MessengerConversation", MessengerConversationSchema);
