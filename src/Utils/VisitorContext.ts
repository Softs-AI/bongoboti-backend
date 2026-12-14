import { Request } from "express";

/** Coarse device bucket derived from the user agent. */
export const detectDevice = (userAgent = "") => {
  const value = userAgent.toLowerCase();
  if (/ipad|tablet|playbook|silk/.test(value)) return "Tablet";
  if (/mobi|android|iphone|ipod|windows phone/.test(value)) return "Mobile";
  if (!value) return "Unknown";
  return "Desktop";
};

/** Turns a referrer URL into a coarse channel name for the sources panel. */
export const detectSource = (referrer = "", host = "") => {
  if (!referrer) return "Direct";
  try {
    const { hostname } = new URL(referrer);
    if (host && hostname.includes(host.replace(/^www\./, ""))) return "Direct";
    if (/google\./.test(hostname)) return "Google";
    if (/facebook\.|fb\./.test(hostname)) return "Facebook";
    if (/instagram\./.test(hostname)) return "Instagram";
    if (/tiktok\./.test(hostname)) return "TikTok";
    if (/youtube\.|youtu\.be/.test(hostname)) return "YouTube";
    if (/bing\./.test(hostname)) return "Bing";
    if (/t\.co|twitter\.|x\.com/.test(hostname)) return "X";
    return hostname.replace(/^www\./, "");
  } catch {
    return "Direct";
  }
};

/** Client ip behind a CDN / reverse proxy, falling back to the raw socket. */
export const getClientIp = (req: Request) => {
  const forwarded = (req.headers["x-forwarded-for"] as string) ?? "";
  return forwarded.split(",")[0].trim() || req.socket.remoteAddress || "";
};
