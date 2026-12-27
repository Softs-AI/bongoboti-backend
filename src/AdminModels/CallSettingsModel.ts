import mongoose, { Document, Schema, Types } from "mongoose";

/** Confirmation calls through the call engine. One document; the secrets are encrypted. */
export interface CallSettingsDocument extends Document {
  key: string;
  /** Calls about orders the Messenger AI took. */
  enabled: boolean;
  /** Calls about orders customers place on the website. */
  websiteEnabled: boolean;
  /** Between the order and the call: the customer may still correct something. */
  waitSeconds: number;
  /** How often a website order is called again when nobody answers. */
  retries: number;
  /** Automatic calls in one day, in Dhaka. */
  dailyLimit: number;
  encryptedApiKey?: string;
  keyEnding?: string;
  encryptedWebhookSecret?: string;
  /** The account at the call engine that the key belongs to. */
  accountName?: string;
  /** What the voice calls the shop. */
  shopName: string;
  /** Said after "confirmed", such as when the parcel comes. */
  deliveryNote: string;
  voice: "FEMALE" | "MALE";
  /** Hours in Dhaka between which customers are called. */
  fromHour: number;
  toHour: number;
  updatedBy?: Types.ObjectId;
}

const CallSettingsSchema = new Schema<CallSettingsDocument>(
  {
    key: { type: String, required: true, unique: true },
    enabled: { type: Boolean, default: false },
    websiteEnabled: { type: Boolean, default: false },
    waitSeconds: { type: Number, default: 90 },
    retries: { type: Number, default: 0 },
    dailyLimit: { type: Number, default: 100 },
    encryptedApiKey: { type: String },
    keyEnding: { type: String },
    encryptedWebhookSecret: { type: String },
    accountName: { type: String },
    shopName: { type: String, default: "বঙ্গবতী" },
    deliveryNote: { type: String, default: "" },
    voice: { type: String, enum: ["FEMALE", "MALE"], default: "FEMALE" },
    fromHour: { type: Number, default: 10 },
    toHour: { type: Number, default: 21 },
    updatedBy: { type: Schema.Types.ObjectId, ref: "Users" },
  },
  { timestamps: true },
);

export default mongoose.model<CallSettingsDocument>("CallSettings", CallSettingsSchema);
