import { HttpStatusCode } from "axios";
import { RequestHandler } from "express";
import AdminSession from "../AdminModels/AdminSessionModel";
import { AddNewHistory } from "../Utils/HistoryUtils";

export const getAllAdminSessions: RequestHandler = async (req, res) => {
  try {
    const sessions = await AdminSession.find({
      isRevoked: false,
      expiresAt: { $gt: new Date() },
    })
      .populate("userId", "name email mobileNumber role profilePicture")
      .sort({ lastActiveAt: -1 })
      .lean();

    return res.status(HttpStatusCode.Ok).json({
      success: true,
      message: "Admin sessions retrieved successfully",
      results: sessions,
    });
  } catch (error: any) {
    return res.status(HttpStatusCode.InternalServerError).json({
      success: false,
      message: "Failed to retrieve admin sessions",
      error: error.message,
    });
  }
};

export const getMyAdminSessions: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;

  try {
    const sessions = await AdminSession.find({
      userId: tokenPayload._id,
      isRevoked: false,
      expiresAt: { $gt: new Date() },
    })
      .sort({ lastActiveAt: -1 })
      .lean();

    return res.status(HttpStatusCode.Ok).json({
      success: true,
      message: "Your sessions retrieved successfully",
      results: sessions,
    });
  } catch (error: any) {
    return res.status(HttpStatusCode.InternalServerError).json({
      success: false,
      message: "Failed to retrieve your sessions",
      error: error.message,
    });
  }
};

export const terminateAdminSession: RequestHandler = async (req, res) => {
  const { sessionId } = req.params;
  const { tokenPayload, user } = req.body;
  const isSuperAdmin = user?.role === "super-admin";

  try {
    const session = await AdminSession.findOne({ sessionId });

    if (!session) {
      return res.status(HttpStatusCode.NotFound).json({
        success: false,
        message: "Session not found",
      });
    }

    if (
      !isSuperAdmin &&
      String(session.userId) !== String(tokenPayload._id)
    ) {
      return res.status(HttpStatusCode.Forbidden).json({
        success: false,
        message: "You can only terminate your own sessions",
      });
    }

    session.isRevoked = true;
    await session.save();

    await AddNewHistory({
      userId: tokenPayload._id,
      title: "Session Terminated",
      descriptions: `Terminated admin session ${sessionId} for user ${session.userId}`,
    });

    return res.status(HttpStatusCode.Ok).json({
      success: true,
      message: "Session terminated successfully",
      terminatedSessionId: sessionId,
      isCurrentSession: sessionId === tokenPayload.sessionId,
    });
  } catch (error: any) {
    return res.status(HttpStatusCode.InternalServerError).json({
      success: false,
      message: "Failed to terminate session",
      error: error.message,
    });
  }
};

export const logoutAdminSession: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;

  try {
    if (tokenPayload?.sessionId) {
      await AdminSession.updateOne(
        { sessionId: tokenPayload.sessionId },
        { $set: { isRevoked: true } }
      );
    }

    await AddNewHistory({
      userId: tokenPayload._id,
      title: "Log Out",
      descriptions: "Logged out from Admin Panel",
    });

    return res.status(HttpStatusCode.Ok).json({
      success: true,
      message: "Logged out successfully",
    });
  } catch (error: any) {
    return res.status(HttpStatusCode.InternalServerError).json({
      success: false,
      message: "Failed to logout",
      error: error.message,
    });
  }
};
