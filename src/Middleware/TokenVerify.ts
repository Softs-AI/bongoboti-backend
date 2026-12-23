import AdminSession from "../AdminModels/AdminSessionModel";
import { verifyToken } from "../Utils/JWT";

const SESSION_ACTIVITY_INTERVAL_MS = 5 * 60 * 1000;

const TokenVerify = async (req: any, res: any, next: any): Promise<void> => {
  try {
    const bearerToken = req?.headers?.authorization;
    const token = bearerToken?.split("Bearer ")[1];

    if (!token) {
      return res.status(401).json({
        success: false,
        message: "Authentication Failed",
      });
    }

    const tokenPayload = await verifyToken(token);

    // Only the admin login issues a sessionId. A storefront token of the same
    // person (password, Google or SMS code) must not open the admin API.
    if (req.isAdminApi && !tokenPayload?.sessionId) {
      return res.status(401).json({
        success: false,
        message: "Session terminated",
        error: { message: "session terminated" },
      });
    }

    if (tokenPayload?.sessionId) {
      const session = await AdminSession.findOne({
        sessionId: tokenPayload.sessionId,
      }).select("isRevoked expiresAt lastActiveAt");

      if (!session || session.isRevoked || session.expiresAt <= new Date()) {
        return res.status(401).json({
          success: false,
          message: "Session terminated",
          error: { message: "session terminated" },
        });
      }

      const shouldTouchActivity =
        !session.lastActiveAt ||
        Date.now() - new Date(session.lastActiveAt).getTime() >
          SESSION_ACTIVITY_INTERVAL_MS;

      if (shouldTouchActivity) {
        session.lastActiveAt = new Date();
        await session.save();
      }
    }

    req.body.tokenPayload = tokenPayload;
    req.body.token = token;
    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: "Authentication Failed",
      error,
    });
  }
};
export default TokenVerify;
