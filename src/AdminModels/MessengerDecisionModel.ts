import mongoose, { Document, Schema, Types } from "mongoose";

/**
 * What the Messenger AI did with a customer's message: which tools it used, what
 * had to be corrected, how it ended. Never holds any text of the chat.
 */
export interface MessengerDecisionDocument extends Document {
  conversationId: Types.ObjectId;
  messageId: string;
  outcome: "sent" | "skipped" | "held" | "handover";
  /** Why a person was called. */
  reason?: string;
  tools: { name: string; ok: boolean }[];
  /** Checks that sent the model's text back to it. */
  corrected: string[];
  cards: number;
  durationMs: number;
  createdAt: Date;
}

const KEEP_SECONDS = 90 * 24 * 60 * 60;

const MessengerDecisionSchema = new Schema<MessengerDecisionDocument>(
  {
    conversationId: { type: Schema.Types.ObjectId, ref: "MessengerConversation", required: true },
    messageId: { type: String, required: true },
    outcome: { type: String, enum: ["sent", "skipped", "held", "handover"], required: true },
    reason: { type: String },
    tools: { type: [{ _id: false, name: String, ok: Boolean }], default: [] },
    corrected: { type: [String], default: [] },
    cards: { type: Number, default: 0 },
    durationMs: { type: Number, default: 0 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
MessengerDecisionSchema.index({ createdAt: 1 }, { expireAfterSeconds: KEEP_SECONDS });
MessengerDecisionSchema.index({ conversationId: 1, createdAt: -1 });

export default mongoose.model<MessengerDecisionDocument>("MessengerDecision", MessengerDecisionSchema);
