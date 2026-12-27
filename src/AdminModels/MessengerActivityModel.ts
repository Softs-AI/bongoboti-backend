import mongoose, { Document, Schema, Types } from "mongoose";

/**
 * What a Messenger customer did, kept because the draft and the order hold only
 * the latest state. Read by src/messenger/timeline.ts, together with the messages and orders.
 */
export interface MessengerActivityDocument extends Document {
  conversationId: Types.ObjectId;
  /** "priced": heard a total. "draft": the order as they wanted it then. "dropped": staff removed it. "call_asked": named a time. */
  kind: "priced" | "draft" | "dropped" | "call" | "call_asked";
  at: Date;
  items?: { id: string; name: string; image: string; price: number; quantity: number }[];
  /** With delivery. */
  total?: number;
  callAt?: Date;
  /** Our own id of this call; see src/calls. */
  ref?: string;
  status?: string;
  reason?: string;
  auto?: boolean;
  answeredAt?: Date;
  endedAt?: Date;
}

const MessengerActivitySchema = new Schema<MessengerActivityDocument>({
  conversationId: { type: Schema.Types.ObjectId, ref: "MessengerConversation", required: true },
  kind: { type: String, enum: ["priced", "draft", "dropped", "call", "call_asked"], required: true },
  at: { type: Date, required: true },
  items: { type: [{ _id: false, id: String, name: String, image: String, price: Number, quantity: Number }], default: undefined },
  total: { type: Number },
  callAt: { type: Date },
  ref: { type: String },
  status: { type: String },
  reason: { type: String },
  auto: { type: Boolean },
  answeredAt: { type: Date },
  endedAt: { type: Date },
});
MessengerActivitySchema.index({ conversationId: 1, at: 1 });
MessengerActivitySchema.index({ ref: 1 }, { unique: true, partialFilterExpression: { ref: { $type: "string" } } });

export default mongoose.model<MessengerActivityDocument>("MessengerActivity", MessengerActivitySchema);
