import mongoose, { Document, Schema } from "mongoose";

/**
 * Where the shop's Meta catalog sync stands (one document).
 *
 * The connection itself — catalog id and access token — lives in the shop
 * settings, so there is one place to set it. This holds only what changes
 * while syncing: it is state, never configuration.
 */
export interface IMetaCatalogState extends Document {
  key: string;
  /** "idle" until a first sync; "running" while one is in progress. */
  syncState: "idle" | "running" | "submitted" | "failed";
  lastSyncAt?: Date;
  lastSyncItemCount?: number;
  /** What went wrong last time (or what was skipped), for the admin. */
  lastSyncError?: string;
  /** Meta's ids for the batch requests of the last full sync. */
  lastBatchHandles: string[];
  /** How the last full sync was grouped, and into how many groups. */
  lastSyncGroupBy?: "none" | "brand" | "category";
  lastSyncGroupCount?: number;
  /** Product sets (groups by brand / category) made in the catalog. */
  setsState?: "idle" | "running" | "done" | "failed";
  setsSummary?: string;
  setsAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const MetaCatalogStateSchema = new Schema<IMetaCatalogState>(
  {
    key: { type: String, default: "shop", unique: true },
    syncState: {
      type: String,
      enum: ["idle", "running", "submitted", "failed"],
      default: "idle",
    },
    lastSyncAt: { type: Date },
    lastSyncItemCount: { type: Number },
    lastSyncError: { type: String },
    lastBatchHandles: { type: [String], default: [] },
    lastSyncGroupBy: { type: String, enum: ["none", "brand", "category"] },
    lastSyncGroupCount: { type: Number },
    setsState: {
      type: String,
      enum: ["idle", "running", "done", "failed"],
      default: "idle",
    },
    setsSummary: { type: String },
    setsAt: { type: Date },
  },
  { timestamps: true },
);

const MetaCatalogState = mongoose.model<IMetaCatalogState>(
  "MetaCatalogState",
  MetaCatalogStateSchema,
);

/** The single state document's filter. */
export const STATE_KEY = { key: "shop" };

export default MetaCatalogState;
