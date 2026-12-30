import mongoose, { Document, Schema, Types } from "mongoose";

/**
 * The Gemini key and model an admin saved from the Integration page. Only the
 * encrypted form of the key is stored; see src/assistant/geminiKey.ts.
 */
export interface AssistantSettingsDocument extends Document {
  /** Which server secret encrypted it: servers with another secret keep their own. */
  server: string;
  encryptedKey?: string;
  /** Last characters of the key, so an admin can tell which one is saved. */
  keyEnding?: string;
  /** The chosen model; without one each message gets the model that suits it. */
  model?: string;
  /** The key for our own hosted models, encrypted like Gemini's. */
  softEncryptedKey?: string;
  softKeyEnding?: string;
  /** Set while Dalal Chat runs on Soft AI instead of Gemini. */
  softModel?: string;
  /** What the shop wants to spend a month at most. Only shown and warned about. */
  monthlyBudgetUsd?: number;
  updatedBy?: Types.ObjectId;
  /** When the key was saved; choosing a model leaves it alone. */
  updatedAt: Date;
}

const AssistantSettingsSchema = new Schema<AssistantSettingsDocument>(
  {
    server: { type: String, required: true, unique: true },
    encryptedKey: { type: String },
    keyEnding: { type: String },
    model: { type: String },
    softEncryptedKey: { type: String },
    softKeyEnding: { type: String },
    softModel: { type: String },
    monthlyBudgetUsd: { type: Number },
    updatedBy: { type: Schema.Types.ObjectId, ref: "Users" },
  },
  { timestamps: true },
);

const AssistantSettings = mongoose.model<AssistantSettingsDocument>(
  "AssistantSettings",
  AssistantSettingsSchema,
);

export default AssistantSettings;
