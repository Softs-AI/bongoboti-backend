import { RequestHandler } from "express";
import VisitorEvent from "../Models/VisitorEventModel";
import {
  detectDevice,
  detectSource,
  getClientIp,
} from "../Utils/VisitorContext";

const ALLOWED_TYPES = [
  "page_view",
  "heartbeat",
  "add_to_cart",
  "checkout",
  "order_placed",
];

/**
 * Public, unauthenticated endpoint the storefront calls on navigation and on
 * key funnel actions. Never throws at the caller: tracking must not be able to
 * break a customer page.
 */
export const trackVisitorEvent: RequestHandler = async (req, res) => {
  try {
    const { sessionId, type, path, title, referrer, userId } = req.body ?? {};

    if (!sessionId || typeof sessionId !== "string") {
      return res
        .status(400)
        .json({ success: false, message: "sessionId is required" });
    }

    const userAgent = req.headers["user-agent"] ?? "";

    await VisitorEvent.create({
      sessionId: sessionId.slice(0, 100),
      type: ALLOWED_TYPES.includes(type) ? type : "page_view",
      path: typeof path === "string" ? path.slice(0, 300) : "/",
      title: typeof title === "string" ? title.slice(0, 200) : "",
      referrer: typeof referrer === "string" ? referrer.slice(0, 300) : "",
      source: detectSource(referrer, req.headers.host),
      device: detectDevice(String(userAgent)),
      // Cloudflare and most CDNs set this; empty when running bare.
      country: (req.headers["cf-ipcountry"] as string) ?? "",
      userAgent: String(userAgent).slice(0, 300),
      ip: getClientIp(req),
      userId: userId || undefined,
    });

    return res.status(201).json({ success: true, message: "Event recorded" });
  } catch (error: any) {
    // Swallow the failure so the storefront never sees a tracking error.
    console.log("track event failed", error?.message);
    return res.status(200).json({ success: false, message: "Event skipped" });
  }
};
