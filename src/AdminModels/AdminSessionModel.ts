const mongoose = require("mongoose");

export interface AdminSessionType {
  sessionId: string;
  userId: string;
  deviceName: string;
  browser: string;
  deviceType: string;
  ipAddress: string;
  city: string;
  region: string;
  country: string;
  locationLabel: string;
  userAgent: string;
  isRevoked: boolean;
  lastActiveAt: Date;
  expiresAt: Date;
}

const adminSessionSchema = new mongoose.Schema(
  {
    sessionId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    userId: {
      type: mongoose.Types.ObjectId,
      required: true,
      ref: "Users",
      index: true,
    },
    deviceName: {
      type: String,
      default: "Unknown",
    },
    browser: {
      type: String,
      default: "Unknown",
    },
    deviceType: {
      type: String,
      default: "Unknown",
    },
    ipAddress: {
      type: String,
      default: "",
    },
    city: {
      type: String,
      default: "",
    },
    region: {
      type: String,
      default: "",
    },
    country: {
      type: String,
      default: "",
    },
    locationLabel: {
      type: String,
      default: "Unknown",
    },
    userAgent: {
      type: String,
      default: "",
    },
    isRevoked: {
      type: Boolean,
      default: false,
      index: true,
    },
    lastActiveAt: {
      type: Date,
      default: Date.now,
    },
    expiresAt: {
      type: Date,
      required: true,
      index: true,
    },
  },
  { timestamps: true }
);

const AdminSession = mongoose.model("AdminSession", adminSessionSchema);

export default AdminSession;
