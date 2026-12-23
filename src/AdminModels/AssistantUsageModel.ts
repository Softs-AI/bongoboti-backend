import mongoose, { Document, Schema, Types } from "mongoose";

/**
 * One request to Gemini: which model, how many tokens, how it went. Google has
 * no API that tells a key its usage, so the shop keeps its own count. Never
 * holds any text of the chat.
 */
export interface AssistantUsageDocument extends Document {
  /** "check" is a key or model being tried out from the settings. */
  kind: "chat" | "check";
  userId?: Types.ObjectId;
  /** Named so because a mongoose document already has `model`. */
  modelId: string;
  ok: boolean;
  status?: number;
  reason?: string;
  inputTokens: number;
  /** The part of inputTokens Google had cached, which costs less. */
  cachedTokens: number;
  /** With thinking tokens, which are billed the same. */
  outputTokens: number;
  /** At the paid price of that day; missing when the model's price is not known. */
  costUsd?: number;
  durationMs: number;
  createdAt: Date;
}

const KEEP_SECONDS = 400 * 24 * 60 * 60;

const AssistantUsageSchema = new Schema<AssistantUsageDocument>(
  {
    kind: { type: String, enum: ["chat", "check"], required: true },
    userId: { type: Schema.Types.ObjectId, ref: "Users" },
    modelId: { type: String, required: true },
    ok: { type: Boolean, required: true },
    status: { type: Number },
    reason: { type: String },
    inputTokens: { type: Number, default: 0 },
    cachedTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
    costUsd: { type: Number },
    durationMs: { type: Number, default: 0 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

AssistantUsageSchema.index({ createdAt: 1 }, { expireAfterSeconds: KEEP_SECONDS });

const AssistantUsage = mongoose.model<AssistantUsageDocument>("AssistantUsage", AssistantUsageSchema);

export default AssistantUsage;
