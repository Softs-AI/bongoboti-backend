import mongoose, { Document, Schema, Types } from "mongoose";

/** The SMS gateway account saved on the Integration page. One document; the secrets are encrypted. */
export interface SmsSettingsDocument extends Document {
  key: string;
  encryptedApiKey?: string;
  encryptedApiSecret?: string;
  keyEnding?: string;
  senderId?: string;
  /** The client name the gateway looks a balance up by. */
  balanceAccount?: string;
  updatedBy?: Types.ObjectId;
}

const SmsSettingsSchema = new Schema<SmsSettingsDocument>(
  {
    key: { type: String, required: true, unique: true },
    encryptedApiKey: { type: String },
    encryptedApiSecret: { type: String },
    keyEnding: { type: String },
    senderId: { type: String },
    balanceAccount: { type: String },
    updatedBy: { type: Schema.Types.ObjectId, ref: "Users" },
  },
  { timestamps: true },
);

export default mongoose.model<SmsSettingsDocument>("SmsSettings", SmsSettingsSchema);
