const mongoose = require("mongoose");

/**
 * Notifications for sensitive admin actions (order cancelled, order changed,
 * product changed / deleted). One document per event; who has read it is kept
 * per admin in `readBy`, so "unread" is always relative to the viewer.
 */

export type AdminNotificationType =
  | "order_cancelled"
  | "order_status_changed"
  | "order_updated"
  | "product_updated"
  | "product_deleted"
  | "messenger_needs_human"
  | "messenger_order_draft"
  | "messenger_order_update"
  | "messenger_assigned"
  | "automation"
  | "confirmation_call";

export type AdminNotificationSeverity = "info" | "warning" | "critical";

export interface NotificationChange {
  field: string;
  label: string;
  from: string;
  to: string;
}

const changeSchema = new mongoose.Schema(
  {
    field: { type: String, required: true },
    label: { type: String, required: true },
    from: { type: String, default: "" },
    to: { type: String, default: "" },
  },
  { _id: false },
);

const readBySchema = new mongoose.Schema(
  {
    user: { type: mongoose.Types.ObjectId, ref: "Users", required: true },
    readAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

const adminNotificationSchema = new mongoose.Schema(
  {
    type: { type: String, required: true, index: true },
    severity: {
      type: String,
      enum: ["info", "warning", "critical"],
      default: "warning",
      index: true,
    },
    title: { type: String, required: true },
    message: { type: String, required: true },
    // What it is about: "order" / "product", its id and a readable label.
    entityType: { type: String, required: true },
    entityId: { type: String, default: "" },
    entityLabel: { type: String, default: "" },
    // Admin-panel path to open the order / product.
    link: { type: String, default: "" },
    actor: { type: mongoose.Types.ObjectId, ref: "Users" },
    actorName: { type: String, default: "" },
    actorRole: { type: String, default: "" },
    changes: { type: [changeSchema], default: [] },
    meta: { type: mongoose.Schema.Types.Mixed, default: {} },
    readBy: { type: [readBySchema], default: [] },
  },
  { timestamps: true },
);

adminNotificationSchema.index({ createdAt: -1 });
adminNotificationSchema.index({ "readBy.user": 1 });

const AdminNotification = mongoose.model(
  "AdminNotification",
  adminNotificationSchema,
);

export default AdminNotification;
