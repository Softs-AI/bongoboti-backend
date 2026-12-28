import mongoose, { Document, Schema, Types } from "mongoose";

/** One time that a Messenger customer needed a person: from the call for help until somebody settled it. */
export interface MessengerCaseDocument extends Document {
  conversationId: Types.ObjectId;
  reason: string;
  openedAt: Date;
  /** Only while nobody has settled it. */
  open?: true;
  closedAt?: Date;
  /** Who settled it. "" for Meta's own inbox, which does not say. */
  closedBy?: string;
}

const MessengerCaseSchema = new Schema<MessengerCaseDocument>({
  conversationId: { type: Schema.Types.ObjectId, ref: "MessengerConversation", required: true },
  reason: { type: String, default: "" },
  openedAt: { type: Date, required: true },
  open: { type: Boolean },
  closedAt: { type: Date },
  closedBy: { type: String },
});
// One open case for each customer, also when two calls for help cross.
MessengerCaseSchema.index({ conversationId: 1 }, { unique: true, partialFilterExpression: { open: true } });
MessengerCaseSchema.index({ openedAt: -1 });
MessengerCaseSchema.index({ closedAt: -1 });

export default mongoose.model<MessengerCaseDocument>("MessengerCase", MessengerCaseSchema);
