import bcrypt from "bcrypt";
import { randomInt } from "crypto";
import { RequestHandler } from "express";
import AdminSession from "../AdminModels/AdminSessionModel";
import Users from "../Models/UserModels";
import { AddNewHistory } from "../Utils/HistoryUtils";
import {
  describeSmsFailure,
  SendMessageToSingleNumber,
} from "../Utils/SendMessage";

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_GAP_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_CODES_PER_DAY = 5;
const MAX_ATTEMPTS = 5;
const MIN_PASSWORD_LENGTH = 8;

const RESET_FIELDS =
  "+adminResetOtpHash +adminResetSentAt +adminResetWindowStart +adminResetSendCount";

/** Same lookup as the login form, limited to accounts that can log in here. */
const findAdmin = (login: unknown) => {
  if (typeof login !== "string" || !login.trim()) return null;
  const value = login.trim();
  return Users.findOne({
    $or: [{ email: value }, { mobileNumber: value }, { username: value }],
    role: { $ne: "user" },
  }).select(RESET_FIELDS);
};

export const sendAdminResetCode: RequestHandler = async (req, res) => {
  // Same answer whether or not the account exists.
  const accepted = {
    success: true,
    message: "If the account exists, a code was sent to its phone number.",
  };

  try {
    const admin = await findAdmin(req.body.login);
    if (!admin?.mobileNumber) return res.status(200).json(accepted);

    const now = Date.now();
    const windowOpen =
      admin.adminResetWindowStart &&
      now - new Date(admin.adminResetWindowStart).getTime() < DAY_MS;
    const sentToday = windowOpen ? (admin.adminResetSendCount ?? 0) : 0;
    const sentJustNow =
      admin.adminResetSentAt &&
      now - new Date(admin.adminResetSentAt).getTime() < RESEND_GAP_MS;

    if (sentJustNow || sentToday >= MAX_CODES_PER_DAY) {
      return res.status(200).json(accepted);
    }

    const code = randomInt(100000, 1000000).toString();
    await Users.updateOne(
      { _id: admin._id },
      {
        $set: {
          adminResetOtpHash: await bcrypt.hash(code, 10),
          adminResetExpiresAt: new Date(now + CODE_TTL_MS),
          adminResetAttempts: 0,
          adminResetSentAt: new Date(now),
          adminResetWindowStart: windowOpen
            ? admin.adminResetWindowStart
            : new Date(now),
          adminResetSendCount: sentToday + 1,
        },
      }
    );

    const failure = await describeSmsFailure(
      await SendMessageToSingleNumber({
        phoneNumber: admin.mobileNumber,
        message: `Your Bongoboti admin password reset code is ${code}. It expires in 10 minutes. Do not share it.`,
        historyMessage: "Admin password reset code (hidden)",
        userId: admin._id,
      })
    );

    if (failure) {
      console.error("Admin reset code not sent:", failure);
      await Users.updateOne(
        { _id: admin._id },
        { $unset: { adminResetOtpHash: "", adminResetSentAt: "" } }
      );
      return res.status(502).json({
        success: false,
        message: "The code could not be sent by SMS. Contact a super admin.",
      });
    }

    return res.status(200).json(accepted);
  } catch (error) {
    console.error(error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to send the code" });
  }
};

export const resetAdminPassword: RequestHandler = async (req, res) => {
  const { login, otp, newPassword } = req.body;
  const rejected = {
    success: false,
    message: "The code is wrong or has expired",
  };

  if (
    typeof newPassword !== "string" ||
    newPassword.length < MIN_PASSWORD_LENGTH
  ) {
    return res.status(400).json({
      success: false,
      message: `New password must be at least ${MIN_PASSWORD_LENGTH} characters`,
    });
  }
  if (typeof otp !== "string" || !/^\d{6}$/.test(otp)) {
    return res.status(400).json(rejected);
  }

  try {
    const admin = await findAdmin(login);
    if (!admin) return res.status(400).json(rejected);

    // The attempt is counted before the code is compared, so parallel guesses
    // cannot get past the limit.
    const claimed = await Users.findOneAndUpdate(
      {
        _id: admin._id,
        adminResetOtpHash: { $type: "string" },
        adminResetExpiresAt: { $gt: new Date() },
        adminResetAttempts: { $lt: MAX_ATTEMPTS },
      },
      { $inc: { adminResetAttempts: 1 } },
      { new: true }
    ).select("+adminResetOtpHash");

    if (!claimed || !(await bcrypt.compare(otp, claimed.adminResetOtpHash))) {
      return res.status(400).json(rejected);
    }

    // Matching on the hash makes the code single use.
    const updated = await Users.findOneAndUpdate(
      { _id: claimed._id, adminResetOtpHash: claimed.adminResetOtpHash },
      {
        $set: { password: await bcrypt.hash(newPassword, 10) },
        $unset: {
          adminResetOtpHash: "",
          adminResetExpiresAt: "",
          adminResetAttempts: "",
        },
      }
    );
    if (!updated) return res.status(400).json(rejected);

    await AdminSession.updateMany(
      { userId: claimed._id, isRevoked: false },
      { $set: { isRevoked: true } }
    );
    await AddNewHistory({
      userId: claimed._id,
      title: "Password Reset",
      descriptions: "Reset the admin panel password with an SMS code",
    });

    return res.status(200).json({
      success: true,
      message: "Password changed. Log in with the new password.",
    });
  } catch (error) {
    console.error(error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to reset the password" });
  }
};
