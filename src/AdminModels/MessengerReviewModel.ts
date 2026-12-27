import mongoose, { Document, Schema, Types } from "mongoose";

/** What the AI thought of one stretch of a Messenger chat; see src/messenger/conduct.ts. */
export interface MessengerReviewDocument extends Document {
  conversationId: Types.ObjectId;
  /** When the first and the last message of the stretch were sent. */
  from: Date;
  to: Date;
  /** Messages with words, by who wrote them: "customer", or an agent's key. */
  counts: { who: string; messages: number }[];
  /** Bad messages. `n` is the place among the same writer's messages in the stretch, from 0. */
  flags: { messageId: Types.ObjectId; who: string; n: number; kind: string; at: Date }[];
  /** How each agent looked after the customer. */
  handling: { who: string; result: string; why: string }[];
}

const MessengerReviewSchema = new Schema<MessengerReviewDocument>(
  {
    conversationId: { type: Schema.Types.ObjectId, ref: "MessengerConversation", required: true },
    from: { type: Date, required: true },
    to: { type: Date, required: true },
    counts: { type: [{ _id: false, who: String, messages: Number }], default: [] },
    flags: { type: [{ _id: false, messageId: Schema.Types.ObjectId, who: String, n: Number, kind: String, at: Date }], default: [] },
    handling: { type: [{ _id: false, who: String, result: String, why: String }], default: [] },
  },
  { timestamps: true },
);
// The same stretch is never saved twice, also when two servers read it at once.
MessengerReviewSchema.index({ conversationId: 1, from: 1 }, { unique: true });
MessengerReviewSchema.index({ to: 1 });

export default mongoose.model<MessengerReviewDocument>("MessengerReview", MessengerReviewSchema);
