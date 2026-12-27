import mongoose, { Document, Schema, Types } from "mongoose";

export interface MessengerMessageDocument extends Document {
  conversationId: Types.ObjectId;
  /** Meta's message id. Unique, because Meta can deliver a message twice. */
  mid?: string;
  /** "page" is staff writing in Meta's own inbox. */
  from: "customer" | "ai" | "admin" | "page";
  text: string;
  attachments: { type: string; url: string }[];
  /** What the AI heard or saw in the attachments. */
  heard?: string;
  /** Product cards, with the prices shown at the time. */
  products: { id: string; slug: string; name: string; price: number; discountPrice: number; mainImageUrl: string }[];
  adminName: string;
  replyToMid?: string;
  /** The emoji the customer put on this message. */
  reaction?: string;
  sentAt: Date;
}

const MessengerMessageSchema = new Schema<MessengerMessageDocument>(
  {
    conversationId: { type: Schema.Types.ObjectId, ref: "MessengerConversation", required: true },
    mid: { type: String },
    from: { type: String, enum: ["customer", "ai", "admin", "page"], required: true },
    text: { type: String, default: "" },
    heard: { type: String },
    // `type` is also Mongoose's own keyword, hence the nested form.
    attachments: { type: [{ _id: false, type: { type: String }, url: { type: String } }], default: [] },
    products: {
      type: [
        {
          _id: false,
          id: String,
          slug: String,
          name: String,
          price: Number,
          discountPrice: Number,
          mainImageUrl: String,
        },
      ],
      default: [],
    },
    adminName: { type: String, default: "" },
    replyToMid: { type: String },
    reaction: { type: String },
    sentAt: { type: Date, required: true },
  },
  { timestamps: true },
);
MessengerMessageSchema.index({ mid: 1 }, { unique: true, partialFilterExpression: { mid: { $type: "string" } } });
MessengerMessageSchema.index({ conversationId: 1, sentAt: -1 });

export default mongoose.model<MessengerMessageDocument>("MessengerMessage", MessengerMessageSchema);
