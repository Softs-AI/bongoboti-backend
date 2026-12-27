import mongoose, { Document, Schema, Types } from "mongoose";

/** What the Messenger AI may say and show about a product beyond the product page. */
export interface ProductKnowledgeDocument extends Document {
  product: Types.ObjectId;
  text: string;
  /** Storage keys. The note says what the photo shows, so the AI can pick the right one. */
  photos: { key: string; note: string }[];
  updatedBy?: Types.ObjectId;
  updatedAt: Date;
}

const ProductKnowledgeSchema = new Schema<ProductKnowledgeDocument>(
  {
    product: { type: Schema.Types.ObjectId, ref: "Product", required: true, unique: true },
    text: { type: String, default: "" },
    photos: { type: [{ _id: false, key: String, note: String }], default: [] },
    updatedBy: { type: Schema.Types.ObjectId, ref: "Users" },
  },
  { timestamps: true },
);

export default mongoose.model<ProductKnowledgeDocument>("ProductKnowledge", ProductKnowledgeSchema);
