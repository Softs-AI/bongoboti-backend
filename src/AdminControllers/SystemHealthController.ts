import { RequestHandler } from "express";
import { buildRealtimeTraffic } from "../Utils/RealtimeTraffic";
import { buildSystemHealthSnapshot } from "../Utils/SystemHealthSnapshot";

export const adminGetSystemHealth: RequestHandler = async (req, res) => {
  try {
    const windowSeconds = Number(req.query.window) || 120;
    const result = await buildSystemHealthSnapshot(windowSeconds);

    res.status(200).json({
      success: true,
      message: "System health retrieved successfully",
      result,
    });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      message: "Failed to read system health",
      error: error?.message,
    });
  }
};

export const adminGetRealtimeTraffic: RequestHandler = async (req, res) => {
  try {
    const windowMinutes = Math.min(
      Math.max(Number(req.query.window) || 30, 5),
      180
    );
    const result = await buildRealtimeTraffic(windowMinutes);

    res.status(200).json({
      success: true,
      message: "Realtime traffic retrieved successfully",
      result,
    });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      message: "Failed to read realtime traffic",
      error: error?.message,
    });
  }
};
