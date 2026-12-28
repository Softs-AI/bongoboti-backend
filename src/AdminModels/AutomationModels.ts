import mongoose, { Document, Schema, Types } from "mongoose";
import type { Rule, Subject } from "../automation/rules";

export interface AutomationRuleDocument extends Document, Rule {
  enabled: boolean;
  /** Nothing from before this moment starts the rule. */
  enabledAt?: Date;
  /** Products that were out of stock at the last look, for "back_in_stock". */
  outOfStock?: string[];
  /** When staff last heard that it fails. */
  failAlertedAt?: Date;
  createdBy: string;
  updatedBy: string;
}

const RuleSchema = new Schema<AutomationRuleDocument>(
  {
    name: { type: String, required: true },
    enabled: { type: Boolean, default: false },
    enabledAt: { type: Date },
    trigger: { type: String, required: true },
    status: { type: String, default: "" },
    threshold: { type: Number, default: 0 },
    conditions: { type: [{ _id: false, field: String, op: String, value: String }], default: [] },
    delayMinutes: { type: Number, default: 0 },
    action: { type: String, required: true },
    text: { type: String, required: true },
    byEmail: { type: Boolean, default: false },
    dailyLimit: { type: Number, default: 50 },
    outOfStock: { type: [String], default: undefined },
    failAlertedAt: { type: Date },
    createdBy: { type: String, default: "" },
    updatedBy: { type: String, default: "" },
  },
  { timestamps: true },
);

export const AutomationRule = mongoose.model<AutomationRuleDocument>("AutomationRule", RuleSchema);

export type RunStatus = "waiting" | "running" | "done" | "skipped" | "failed";

/** One time that a rule applied to somebody. Also what stops it from applying twice. */
export interface AutomationRunDocument extends Document {
  ruleId: Types.ObjectId;
  ruleName: string;
  /** The rule and the subject's own key. */
  key: string;
  status: RunStatus;
  dueAt: Date;
  subject: Subject;
  marketing: boolean;
  /** Whom it wrote to: a phone or a conversation. */
  customer?: string;
  attempts: number;
  /** Why it was skipped or failed. */
  note: string;
  startedAt?: Date;
  finishedAt?: Date;
  createdAt: Date;
}

const KEEP_SECONDS = 180 * 24 * 60 * 60;

const RunSchema = new Schema<AutomationRunDocument>(
  {
    ruleId: { type: Schema.Types.ObjectId, ref: "AutomationRule", required: true },
    ruleName: { type: String, required: true },
    key: { type: String, required: true },
    status: { type: String, enum: ["waiting", "running", "done", "skipped", "failed"], default: "waiting" },
    dueAt: { type: Date, required: true },
    subject: { type: Schema.Types.Mixed, required: true },
    marketing: { type: Boolean, default: false },
    customer: { type: String },
    attempts: { type: Number, default: 0 },
    note: { type: String, default: "" },
    startedAt: { type: Date },
    finishedAt: { type: Date },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
RunSchema.index({ key: 1 }, { unique: true });
RunSchema.index({ status: 1, dueAt: 1 });
RunSchema.index({ ruleId: 1, createdAt: -1 });
RunSchema.index({ customer: 1, finishedAt: -1 }, { sparse: true });
RunSchema.index({ createdAt: 1 }, { expireAfterSeconds: KEEP_SECONDS });

export const AutomationRun = mongoose.model<AutomationRunDocument>("AutomationRun", RunSchema);

/** Phones that want no marketing from the rules. */
const OptOutSchema = new Schema({ phone: { type: String, required: true, unique: true }, by: { type: String, default: "" } }, { timestamps: true });

export const AutomationOptOut = mongoose.model<Document & { phone: string; by: string; createdAt: Date }>("AutomationOptOut", OptOutSchema);
