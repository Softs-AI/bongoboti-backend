import mongoose, { Document, Schema } from "mongoose";
import type { ModelAlias, ModelPrice } from "../assistant/geminiPricePage";

/** The last copy of Google's price page that could be read; see src/assistant/geminiPrices.ts. */
export interface AssistantPriceListDocument extends Document {
  provider: string;
  models: ModelPrice[];
  /** Old model names Google answers with a newer model. */
  aliases: ModelAlias[];
  syncedAt: Date;
}

const AssistantPriceListSchema = new Schema<AssistantPriceListDocument>({
  provider: { type: String, required: true, unique: true },
  models: { type: Schema.Types.Mixed, default: [] } as any,
  aliases: { type: Schema.Types.Mixed, default: [] } as any,
  syncedAt: { type: Date, required: true },
});

const AssistantPriceList = mongoose.model<AssistantPriceListDocument>("AssistantPriceList", AssistantPriceListSchema);

export default AssistantPriceList;
