import mongoose, { Document, Schema, Types } from "mongoose";
import type { ChatCard } from "../assistant/types";

import type { PrivateCopy } from "../assistant/privacy";
import type { PendingActionCard } from "../assistant/actionPreview";

export const ASSISTANT_MESSAGE_ROLES = ["user", "assistant"] as const;
export type AssistantMessageRole = (typeof ASSISTANT_MESSAGE_ROLES)[number];

/** A product the assistant showed as a card. Only what the card needs. */
export interface AssistantProductCard {
  id: string;
  name: string;
  productCode?: string;
  price?: number;
  discountPrice?: number;
  stock?: number;
  image?: string;
  category?: string;
}

export interface AssistantStoredMessage {
  role: AssistantMessageRole;
  content: string;
  /** Products the reply showed as cards (at most 8). */
  products?: AssistantProductCard[];
  /** Order, customer, sales, ... cards of the reply (see assistant/cards.ts). */
  cards?: ChatCard[];
  /**
   * The text as the AI provider may see it, with placeholders for private
   * values, and those values (see assistant/privacy.ts). Only messages that
   * have it are replayed to the model.
   */
  ai?: PrivateCopy;
  toolName?: string;
  /** A change waiting for (or answered with) the admin's Yes/No. */
  action?: PendingActionCard;
  at: Date;
}

export interface AssistantConversationDocument extends Document {
  userId: Types.ObjectId;
  /** Only user/assistant text; the controller keeps the last 60. */
  messages: AssistantStoredMessage[];
  lastSeenAt: Date;
  /**
   * The live chat's lasting id (24 hex). It becomes the history entry's _id
   * when the chat is filed, and comes back when it is reopened, so a link to
   * a chat (?chat=) keeps working through any number of reopenings.
   */
  chatId?: string;
  createdAt: Date;
  updatedAt: Date;
}

export const ProductCardSchema = new Schema<AssistantProductCard>(
  {
    id: { type: String, required: true },
    name: { type: String, required: true },
    productCode: { type: String, required: false },
    price: { type: Number, required: false },
    discountPrice: { type: Number, required: false },
    stock: { type: Number, required: false },
    image: { type: String, required: false },
    category: { type: String, required: false },
  },
  { _id: false },
);

export const MessageSchema = new Schema<AssistantStoredMessage>(
  {
    role: { type: String, enum: ASSISTANT_MESSAGE_ROLES, required: true },
    content: { type: String, required: true },
    products: { type: [ProductCardSchema], default: undefined },
    // Built and bounded by assistant/cards.ts; each kind has its own shape.
    cards: { type: [Schema.Types.Mixed], default: undefined } as any,
    ai: { type: Schema.Types.Mixed, default: undefined } as any,
    toolName: { type: String, required: false },
    // Built and bounded by assistant/actionPreview.ts.
    action: { type: Schema.Types.Mixed, default: undefined } as any,
    at: { type: Date, default: Date.now },
  },
  { _id: false },
);

const AssistantConversationSchema = new Schema<AssistantConversationDocument>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      required: true,
      ref: "Users",
    },
    messages: { type: [MessageSchema], default: [] },
    lastSeenAt: { type: Date, default: Date.now },
    chatId: { type: String, required: false },
  },
  { timestamps: true },
);

// One conversation per user.
AssistantConversationSchema.index({ userId: 1 }, { unique: true });

const AssistantConversation = mongoose.model<AssistantConversationDocument>(
  "AssistantConversation",
  AssistantConversationSchema,
);

export default AssistantConversation;
