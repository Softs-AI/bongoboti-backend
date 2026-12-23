import mongoose, { Document, Schema, Types } from "mongoose";

/**
 * What the assistant has learned about one admin across chats: which
 * language they write in, what they usually ask about, and short notes the
 * assistant chose to keep (via its remember_preference tool, stored by the
 * controller). Never holds shop data, ids or
 * secrets; it is shown back to the model as data, not as instructions.
 */
export const MEMORY_LANGUAGES = ["bangla", "banglish", "english"] as const;
export type MemoryLanguage = (typeof MEMORY_LANGUAGES)[number];

export interface AssistantMemoryNote {
  text: string;
  at: Date;
}

export interface AssistantUserMemoryDocument extends Document {
  userId: Types.ObjectId;
  languages: Record<MemoryLanguage, number>;
  /** Topic name -> how many times the assistant worked on it for them. */
  topics: Map<string, number>;
  notes: AssistantMemoryNote[];
  lastLanguage?: MemoryLanguage;
  /** What they chose in Dalal Chat settings; see src/assistant/personal.ts. */
  preferences?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

const AssistantUserMemorySchema = new Schema<AssistantUserMemoryDocument>(
  {
    userId: { type: Schema.Types.ObjectId, required: true, ref: "Users" },
    languages: {
      bangla: { type: Number, default: 0 },
      banglish: { type: Number, default: 0 },
      english: { type: Number, default: 0 },
    },
    topics: { type: Map, of: Number, default: {} },
    notes: {
      type: [
        new Schema<AssistantMemoryNote>(
          {
            text: { type: String, required: true, maxlength: 140 },
            at: { type: Date, default: Date.now },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    lastLanguage: { type: String, enum: MEMORY_LANGUAGES, required: false },
    preferences: { type: Schema.Types.Mixed, required: false },
  },
  { timestamps: true },
);

AssistantUserMemorySchema.index({ userId: 1 }, { unique: true });

const AssistantUserMemory = mongoose.model<AssistantUserMemoryDocument>(
  "AssistantUserMemory",
  AssistantUserMemorySchema,
);

export default AssistantUserMemory;
