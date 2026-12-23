import mongoose, { Document, Schema } from "mongoose";

/**
 * What Google's own limit errors said about a key: whether its project is on
 * the free tier, and which models have no free quota for it. No API tells this.
 */
export interface AssistantKeyQuotaDocument extends Document {
  /** A one-way hash; the key cannot be read from it. */
  keyId: string;
  tier?: "free" | "paid";
  noFreeQuota: { model: string; at: Date }[];
}

const AssistantKeyQuotaSchema = new Schema<AssistantKeyQuotaDocument>(
  {
    keyId: { type: String, required: true, unique: true },
    tier: { type: String, enum: ["free", "paid"] },
    noFreeQuota: { type: [{ _id: false, model: String, at: Date }], default: [] },
  },
  { timestamps: true },
);

const AssistantKeyQuota = mongoose.model<AssistantKeyQuotaDocument>("AssistantKeyQuota", AssistantKeyQuotaSchema);

export default AssistantKeyQuota;
