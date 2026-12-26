import mongoose, { Document, Schema, Types } from "mongoose";

/**
 * The Facebook Page connection. One document. The token, the app secret and
 * the verify token are stored encrypted only; see src/messenger/secrets.ts.
 */
export interface MessengerSettingsDocument extends Document {
  key: string;
  appId?: string;
  pageId?: string;
  pageName?: string;
  encryptedPageToken?: string;
  tokenEnding?: string;
  encryptedAppSecret?: string;
  encryptedVerifyToken?: string;
  aiEnabled: boolean;
  /** Delivery time, returns, payment, staff hours: what the AI may tell. */
  shopFacts: string;
  /** Who gets an email when a customer needs a person or an order comes in. */
  alertEmails: string[];
  updatedBy?: Types.ObjectId;
}

const MessengerSettingsSchema = new Schema<MessengerSettingsDocument>(
  {
    key: { type: String, required: true, unique: true },
    appId: { type: String },
    pageId: { type: String },
    pageName: { type: String },
    encryptedPageToken: { type: String },
    tokenEnding: { type: String },
    encryptedAppSecret: { type: String },
    encryptedVerifyToken: { type: String },
    aiEnabled: { type: Boolean, default: false },
    shopFacts: { type: String, default: "" },
    alertEmails: { type: [String], default: [] },
    updatedBy: { type: Schema.Types.ObjectId, ref: "Users" },
  },
  { timestamps: true },
);

export default mongoose.model<MessengerSettingsDocument>("MessengerSettings", MessengerSettingsSchema);
