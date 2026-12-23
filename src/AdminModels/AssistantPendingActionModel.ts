import mongoose, { Document, Schema, Types } from "mongoose";

/**
 * A change the assistant prepared and the admin has not confirmed yet.
 * Only the admin who asked can answer it, once, before
 * it expires. `args` are the validated tool arguments. No tool takes a key or
 * a password. Old rows are removed by the TTL index.
 */
export type PendingActionState = "pending" | "running" | "done" | "declined" | "failed";

export interface AssistantPendingActionDocument extends Document {
  userId: Types.ObjectId;
  tool: string;
  args: Record<string, unknown>;
  status: PendingActionState;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const AssistantPendingActionSchema = new Schema<AssistantPendingActionDocument>(
  {
    userId: { type: Schema.Types.ObjectId, required: true, ref: "Users" },
    tool: { type: String, required: true },
    args: { type: Schema.Types.Mixed, default: {} },
    status: {
      type: String,
      enum: ["pending", "running", "done", "declined", "failed"],
      default: "pending",
    },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true, minimize: false },
);

// Answered or not, a row is gone a day after it could last be answered.
AssistantPendingActionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 24 * 60 * 60 });
AssistantPendingActionSchema.index({ userId: 1, status: 1 });

const AssistantPendingAction = mongoose.model<AssistantPendingActionDocument>(
  "AssistantPendingAction",
  AssistantPendingActionSchema,
);

export default AssistantPendingAction;
