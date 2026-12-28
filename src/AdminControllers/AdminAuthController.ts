import { HttpStatusCode } from "axios";
import bcrypt from "bcrypt";
import { RequestHandler } from "express";
import AdminSession from "../AdminModels/AdminSessionModel";
import AffiliateUsers from "../AdminModels/AffiliateUserModel";
import { ADMIN_ROLES } from "../Middleware/adminAccess";
import Users from "../Models/UserModels";
import {
  ADMIN_SESSION_TTL_MS,
  buildAdminSessionContext,
} from "../Utils/AdminSessionUtils";
import { AddNewHistory } from "../Utils/HistoryUtils";
import { generateAdminJWTToken } from "../Utils/JWT";

export const verifyAdminUser: RequestHandler = async (req, res) => {
  const { name, email, password, deviceName, browser } = req.body;
  try {
    const isExist = await Users.findOne({
      $or: [{ email: email }, { mobileNumber: email }, { username: email }],
    });
    if (isExist) {
      if (isExist.role !== "user") {
        const passwordMatch = await bcrypt.compare(password, isExist.password);
        if (passwordMatch) {
          const sessionContext = await buildAdminSessionContext(
            req,
            deviceName,
            browser
          );
          const expiresAt = new Date(Date.now() + ADMIN_SESSION_TTL_MS);

          await AdminSession.create({
            ...sessionContext,
            userId: isExist._id,
            expiresAt,
            lastActiveAt: new Date(),
          });

          const token = await generateAdminJWTToken(
            isExist._id,
            sessionContext.sessionId
          );
          await AddNewHistory({
            userId: isExist?._id,
            title: "Log In",
            descriptions: `Logged In To Admin Panel from ${sessionContext.deviceName} (${sessionContext.browser}) - ${sessionContext.locationLabel}`,
          });
          const {
            password: _hash,
            otp: _otp,
            otpExpiresAt: _otpExpiresAt,
            ...safeUser
          } = isExist.toObject();
          res.status(201).json({
            message: "Admin verified",
            userData: safeUser,
            token,
            sessionId: sessionContext.sessionId,
          });
        } else {
          res.status(400).json({ message: "Incorrect password" });
        }
      } else {
        res.status(400).json({ message: "He he you are not an admin" });
      }
    } else {
      res.status(400).json({ message: "User not found" });
    }
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to verify user", error: error.message });
  }
};

export const makeNewAdmin: RequestHandler = async (req, res) => {
  const { userId, role = "admin" } = req.body;
  if (role !== "user" && !ADMIN_ROLES.includes(role)) {
    return res.status(400).json({ message: "Choose a valid role" });
  }
  try {
    const user = await Users.findOne({ _id: userId });
    if (user) {
      user.role = role;

      // If user is now a collaborator, check if earnings model exists — if not, create it
      if (user.role === "collaborator") {
        const existingEarning = await AffiliateUsers.findOne({
          affiliateUser: user._id,
        });

        if (!existingEarning) {
          await AffiliateUsers.create({
            affiliateUser: user._id,
          });
        }
      }

      const updatedUser = await user.save();

      res.status(200).json({
        message: "User role updated successfully",
        result: updatedUser,
      });
    } else {
      res.status(400).json({ message: "User not found" });
    }
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to verify user", error: error.message });
  }
};

export const getAdminList: RequestHandler = async (req, res) => {
  try {
    try {
      const adminUsers = await Users.find({ role: { $ne: "user" } }).select(
        "-password -otp -otpExpiresAt"
      );
      res.status(200).json({
        status: true,
        message: "Admin users list retrieved successfully",
        results: adminUsers,
      });
    } catch (error: any) {
      res.status(500).json({
        message: "Failed to get admin users list",
        error: error.message,
      });
    }
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to verify user", error: error.message });
  }
};

export const getLoggedInAdminDetails: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;

  try {
    const userDetails = await Users.findById(tokenPayload._id)
      .select(
        "name role mobileNumber division district deliveryAddress profilePicture email username"
      )
      .lean();

    if (!userDetails) {
      return res.status(HttpStatusCode.NotFound).json({
        success: false,
        message: "No user found with the provided User ID",
      });
    }

    return res.status(HttpStatusCode.Ok).json({
      success: true,
      message: "User Details retrieve By User id Successful",
      result: userDetails,
    });
  } catch (error) {
    return res.status(HttpStatusCode.InternalServerError).json({
      success: false,
      message: "Internal server error",
      error,
    });
  }
};

export const getSingleUserDetailsByEmail: RequestHandler = async (req, res) => {
  const { email } = req.params;
  try {
    const userDetails = await Users.findOne({
      $or: [{ email: email }, { mobileNumber: email }],
    });

    res.status(200).json({
      status: true,
      message: "Users details retrieved successfully",
      result: userDetails,
    });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to get users list", error: error.message });
  }
};

// Change Password Handler
export const changePassword: RequestHandler = async (req, res) => {
  const { email, oldPassword, newPassword } = req.body;

  try {
    // Check if user exists
    const user = await Users.findOne({
      $or: [{ email: email }, { mobileNumber: email }, { username: email }],
    });

    if (!user) {
      return res.status(400).json({ message: "User not found" });
    }

    // Verify old password
    const isPasswordMatch = await bcrypt.compare(oldPassword, user.password);
    if (!isPasswordMatch) {
      return res.status(400).json({ message: "Old password is incorrect" });
    }

    // Hash the new password
    const hashedNewPassword = await bcrypt.hash(newPassword, 10);

    // Update the password in the database
    user.password = hashedNewPassword;
    await user.save();

    // Respond to the client
    res.status(200).json({ message: "Password changed successfully" });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to change password", error: error.message });
  }
};
