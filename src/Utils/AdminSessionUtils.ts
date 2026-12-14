import axios from "axios";
import { randomUUID } from "crypto";
import { Request } from "express";
import { detectDevice, getClientIp } from "./VisitorContext";

export const createSessionId = () => randomUUID().replace(/-/g, "");

export const parseBrowser = (userAgent = "") => {
  const ua = userAgent;
  if (/Edg\//.test(ua)) return "Edge";
  if (/OPR\/|Opera/.test(ua)) return "Opera";
  if (/Chrome\//.test(ua) && !/Edg\//.test(ua)) return "Chrome";
  if (/Firefox\//.test(ua)) return "Firefox";
  if (/Safari\//.test(ua) && !/Chrome\//.test(ua)) return "Safari";
  if (/MSIE|Trident/.test(ua)) return "Internet Explorer";
  return "Unknown";
};

export const parseDeviceName = (userAgent = "") => {
  const ua = userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua) && /Mobile/.test(ua)) return "Android Phone";
  if (/Android/.test(ua)) return "Android Tablet";
  if (/Windows NT 10/.test(ua)) return "Windows 10/11";
  if (/Windows NT 6\.3/.test(ua)) return "Windows 8.1";
  if (/Windows NT 6\.1/.test(ua)) return "Windows 7";
  if (/Windows/.test(ua)) return "Windows";
  if (/Mac OS X/.test(ua)) return "macOS";
  if (/CrOS/.test(ua)) return "Chrome OS";
  if (/Linux/.test(ua)) return "Linux";
  return detectDevice(userAgent);
};

const isPrivateIp = (ip: string) => {
  const normalized = ip.replace("::ffff:", "");
  return (
    !normalized ||
    normalized === "127.0.0.1" ||
    normalized === "::1" ||
    normalized.startsWith("192.168.") ||
    normalized.startsWith("10.") ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(normalized)
  );
};

export const resolveLocationFromIp = async (ip: string) => {
  if (isPrivateIp(ip)) {
    return {
      city: "",
      region: "",
      country: "",
      locationLabel: "Local network",
    };
  }

  try {
    const { data } = await axios.get(
      `http://ip-api.com/json/${encodeURIComponent(ip)}`,
      {
        params: { fields: "status,country,regionName,city" },
        timeout: 4000,
      }
    );

    if (data?.status !== "success") {
      return {
        city: "",
        region: "",
        country: "",
        locationLabel: "Unknown",
      };
    }

    const parts = [data.city, data.regionName, data.country].filter(Boolean);
    return {
      city: data.city ?? "",
      region: data.regionName ?? "",
      country: data.country ?? "",
      locationLabel: parts.length ? parts.join(", ") : "Unknown",
    };
  } catch {
    return {
      city: "",
      region: "",
      country: "",
      locationLabel: "Unknown",
    };
  }
};

export const buildAdminSessionContext = async (
  req: Request,
  clientDeviceName?: string,
  clientBrowser?: string
) => {
  const userAgent = String(req.headers["user-agent"] ?? "");
  const ipAddress = getClientIp(req);
  const location = await resolveLocationFromIp(ipAddress);

  return {
    sessionId: createSessionId(),
    deviceName: clientDeviceName?.trim() || parseDeviceName(userAgent),
    browser: clientBrowser?.trim() || parseBrowser(userAgent),
    deviceType: detectDevice(userAgent),
    ipAddress,
    userAgent: userAgent.slice(0, 500),
    ...location,
  };
};

export const ADMIN_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
