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
  /** Set while Meta does not let the Page write; see src/messenger/restriction.ts. */
  restrictedSince?: Date;
  nextTryAt?: Date;
  /** Meta's own words and code for it. */
  restrictedReason?: string;
  /** Customers hear of every step of their order since then; without it they do not. */
  orderUpdatesSince?: Date | null;
  /** Names of the messages Meta approves for sending after 24 hours. */
  orderTemplates: string[];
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
    restrictedSince: { type: Date },
    nextTryAt: { type: Date },
    restrictedReason: { type: String },
    orderUpdatesSince: { type: Date },
    orderTemplates: { type: [String], default: [] },
    updatedBy: { type: Schema.Types.ObjectId, ref: "Users" },
  },
  { timestamps: true },
);

export default mongoose.model<MessengerSettingsDocument>("MessengerSettings", MessengerSettingsSchema);
