import mongoose from "mongoose";

export type VisitorEventType =
  | "page_view"
  | "heartbeat"
  | "add_to_cart"
  | "checkout"
  | "order_placed";

const visitorEventSchema = new mongoose.Schema(
  {
    /** Anonymous browser session id generated on the storefront. */
    sessionId: {
      type: String,
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: ["page_view", "heartbeat", "add_to_cart", "checkout", "order_placed"],
      default: "page_view",
      index: true,
    },
    path: {
      type: String,
      default: "/",
    },
    title: {
      type: String,
      default: "",
    },
    /** Normalised traffic source: Direct, Google, Facebook, ... */
    source: {
      type: String,
      default: "Direct",
    },
    referrer: {
      type: String,
      default: "",
    },
    device: {
      type: String,
      enum: ["Mobile", "Tablet", "Desktop", "Unknown"],
      default: "Unknown",
    },
    country: {
      type: String,
      default: "",
    },
    userAgent: {
      type: String,
      default: "",
    },
    ip: {
      type: String,
      default: "",
    },
    userId: {
      type: mongoose.Types.ObjectId,
      required: false,
      ref: "Users",
    },
  },
  { timestamps: true }
);

// Realtime reads always slice by time, and old rows have no value here.
visitorEventSchema.index({ createdAt: -1 });
visitorEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 7 });

const VisitorEvent = mongoose.model("VisitorEvent", visitorEventSchema);

export default VisitorEvent;
