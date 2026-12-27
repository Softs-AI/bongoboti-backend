import mongoose, { Document, Schema, Types } from "mongoose";

/**
 * Every Advance AI turn in one place: what the admin asked, what was answered, which tools ran and
 * in which language. Nothing here is ever cleared by the admin: it is the
 * record to study the assistant on, and it outlives any chat history limit.
 *
 * Only the admin's text and the final reply are kept, like the chats
 * themselves: tool arguments and tool output never land here. Customers' names
 * and numbers, amounts and counts are stored as placeholders ([[customer_1]]),
 * so the record can be studied without exposing anyone.
 */
export interface AssistantTurnLogDocument extends Document {
  userId: Types.ObjectId;
  message: string;
  imageCount: number;
  reply: string;
  language: "bangla" | "banglish" | "english";
  tools: { name: string; ok: boolean }[];
  productCount: number;
  durationMs: number;
  createdAt: Date;
}

const AssistantTurnLogSchema = new Schema<AssistantTurnLogDocument>(
  {
    userId: { type: Schema.Types.ObjectId, required: true, ref: "Users" },
    message: { type: String, default: "" },
    imageCount: { type: Number, default: 0 },
    reply: { type: String, default: "" },
    language: { type: String, enum: ["bangla", "banglish", "english"], required: true },
    tools: {
      type: [{ _id: false, name: { type: String, required: true }, ok: { type: Boolean, required: true } }],
      default: [],
    },
    productCount: { type: Number, default: 0 },
    durationMs: { type: Number, default: 0 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

AssistantTurnLogSchema.index({ createdAt: -1 });
AssistantTurnLogSchema.index({ userId: 1, createdAt: -1 });

const AssistantTurnLog = mongoose.model<AssistantTurnLogDocument>(
  "AssistantTurnLog",
  AssistantTurnLogSchema,
);

export default AssistantTurnLog;
