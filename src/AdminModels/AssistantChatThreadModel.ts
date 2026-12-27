import mongoose, { Document, Schema, Types } from "mongoose";
import type { AssistantStoredMessage } from "./AssistantConversationModel";
import { MessageSchema } from "./AssistantConversationModel";

/**
 * A finished chat, set aside when the admin starts a new one. The live chat
 * stays in AssistantConversation (one per user); this collection only
 * holds the earlier ones for the Advance AI history list.
 */
export interface AssistantChatThreadDocument extends Document {
  userId: Types.ObjectId;
  title: string;
  messages: AssistantStoredMessage[];
  /** When the last message in it was written. */
  lastMessageAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const AssistantChatThreadSchema = new Schema<AssistantChatThreadDocument>(
  {
    userId: { type: Schema.Types.ObjectId, required: true, ref: "Users" },
    title: { type: String, required: true, maxlength: 120 },
    messages: { type: [MessageSchema], default: [] },
    lastMessageAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);

AssistantChatThreadSchema.index({ userId: 1, lastMessageAt: -1 });

const AssistantChatThread = mongoose.model<AssistantChatThreadDocument>(
  "AssistantChatThread",
  AssistantChatThreadSchema,
);

export default AssistantChatThread;
