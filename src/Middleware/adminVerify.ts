import { HttpStatusCode } from "axios";
import Users from "../Models/UserModels";
import { adminRoutePath, canCallAdminRoute } from "./adminAccess";

const AdminVerify = async (req: any, res: any, next: any): Promise<void> => {
  try {
    const { tokenPayload } = req.body;

    const dbUserDoc = await Users.findOne({ _id: tokenPayload._id });
    if (dbUserDoc === null) {
      return res
        .status(HttpStatusCode.NotFound)
        .json({ success: false, message: "User not found", user: null });
    }
    if (dbUserDoc.role === "user") {
      return res.status(HttpStatusCode.Forbidden).json({
        success: false,
        message: "He he you are not an admin",
      });
    }
    if (!canCallAdminRoute(dbUserDoc.role, req.method, adminRoutePath(req))) {
      return res.status(HttpStatusCode.Forbidden).json({
        success: false,
        message: "Your role does not have access to this",
      });
    }
    req.body.user = dbUserDoc;
    next();
  } catch (error) {
    return res.status(HttpStatusCode.InternalServerError).json({
      success: false,
      message: "Something Went Wrong",
      error,
    });
  }
};
export default AdminVerify;
