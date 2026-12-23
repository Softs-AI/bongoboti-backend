import { HttpStatusCode } from "axios";
import { RequestHandler } from "express";
import Users from "../Models/UserModels";
import { randomInt } from "crypto";
import { generateJWTToken } from "../Utils/JWT";
import Wishlist from "../Models/WishlistModels";
import Cart from "../Models/CardModel";
import bcrypt from "bcrypt";
import Order from "../Models/OrderModel";
import { calculateMetricsForDate } from "../Utils/OrderSummeryCalculate";
import { calculateCategoryAndBrandQuantities } from "../Utils/OrdersSummerGenerateFunction";
import { SendMessageToSingleNumber } from "../Utils/SendMessage";
import { isBengaliText } from "../Utils/isBanglaText";
import { buildProfileFields } from "../Utils/profileFields";
import axios from "axios";
import { GOOGLE_CLIENT_ID } from "../Config";
import { BD_PHONE_HINT, normaliseBdPhone } from "../Utils/phoneNumber";

const OTP_TTL_MS = 10 * 60 * 1000; // the SMS promises 10 minutes

/** Fields a customer may set on their own account (signup and profile edit). */
const SELF_EDITABLE_FIELDS = [
  "name",
  "email",
  "mobileNumber",
  "username",
  "profilePicture",
  "division",
  "district",
  "zipCode",
  "deliveryAddress",
] as const;

const pickSelfEditable = (body: any) => {
  const picked: Record<string, any> = {};
  for (const field of SELF_EDITABLE_FIELDS) {
    if (body && Object.prototype.hasOwnProperty.call(body, field)) {
      picked[field] =
        typeof body[field] === "string" ? body[field].trim() : body[field];
    }
  }
  return picked;
};

const LEGACY_GOOGLE_PASSWORD = "googleUser";

/**
 * Whether the account has a password the customer actually chose. Google
 * accounts used to be created with the fixed password "googleUser"; that hash
 * must never count as a password (or let anyone log in with it).
 */
export const hasRealPassword = async (user: any) => {
  if (!user?.password) return false;
  if (user.signUpMethod === "google") {
    try {
      if (await bcrypt.compare(LEGACY_GOOGLE_PASSWORD, user.password)) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
};

/** Email/password registration. Google accounts go through `googleAuth`. */
export const addNewUser: RequestHandler = async (req, res) => {
  try {
    const { email, username, password } = req.body;
    const fields = pickSelfEditable(req.body);

    if (typeof password !== "string" || password.length < 6) {
      return res
        .status(400)
        .json({ message: "Password must be at least 6 characters" });
    }

    // An existing email/username/phone is reported, never logged into: this
    // endpoint used to answer with a token for the existing account.
    // (201 is kept because the apps already treat it as "not created".)
    if (email && (await Users.exists({ email: String(email).trim() }))) {
      return res.status(201).json({ message: "Email is already in use" });
    }
    if (username && (await Users.exists({ username: String(username).trim() }))) {
      return res.status(201).json({ message: "Username is already in use" });
    }
    if (
      fields.mobileNumber &&
      (await Users.exists({ mobileNumber: fields.mobileNumber }))
    ) {
      return res.status(201).json({
        message:
          "This mobile number already has an account. Log in or use Forgot password.",
      });
    }

    const hashPassword = await bcrypt.hash(password, 10);

    const newUser = new Users({
      ...fields,
      // Overrides the raw body values: the birthday is pinned to UTC and split
      // into month/day.
      ...buildProfileFields(req.body),
      role: "user",
      signUpMethod: "credentials",
      signUpBy: "self",
      password: hashPassword,
    });

    const result = await newUser.save();
    const token = await generateJWTToken(result._id);
    const { password: _hash, otp: _otp, ...safeUser } = result.toObject();

    res
      .status(200)
      .json({ message: "User added successfully", user: safeUser, token: token });
  } catch (error: any) {
    res
      .status(500)
      .json({ message: "Failed to add user", error: error.message });
  }
};

/**
 * Google sign-in / sign-up. The storefront passes the Google ID token it got
 * from Google; it is verified with Google here, so a caller can only ever
 * obtain a session for an email Google vouches for.
 */
export const googleAuth: RequestHandler = async (req, res) => {
  const { idToken } = req.body;
  if (typeof idToken !== "string" || !idToken) {
    return res.status(400).json({ success: false, message: "Missing Google token" });
  }

  try {
    const { data: google } = await axios.get(
      "https://oauth2.googleapis.com/tokeninfo",
      { params: { id_token: idToken }, timeout: 8000 },
    );

    if (GOOGLE_CLIENT_ID) {
      if (google?.aud !== GOOGLE_CLIENT_ID) {
        return res
          .status(401)
          .json({ success: false, message: "Google token is not for this app" });
      }
    } else {
      console.warn(
        "GOOGLE_CLIENT_ID is not set on the backend; Google tokens are accepted without an audience check.",
      );
    }
    const emailVerified =
      google?.email_verified === true || google?.email_verified === "true";
    if (!google?.email || !emailVerified) {
      return res
        .status(401)
        .json({ success: false, message: "Google email is not verified" });
    }

    const email = String(google.email).toLowerCase();
    let user = await Users.findOne({
      email: { $regex: `^${email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" },
    });
    let isNewUser = false;

    if (!user) {
      user = await new Users({
        name: google.name || email.split("@")[0],
        email,
        profilePicture: google.picture ?? "",
        role: "user",
        mobileNumber: "",
        password: "",
        signUpMethod: "google",
        signUpBy: "self",
      }).save();
      isNewUser = true;
    } else if (!user.profilePicture && google.picture) {
      user.profilePicture = google.picture;
      await user.save();
    }

    const token = await generateJWTToken(user._id);
    res.status(200).json({
      success: true,
      message: isNewUser ? "Account created with Google" : "Signed in with Google",
      token,
      isNewUser,
      needsProfileCompletion:
        !normaliseBdPhone(user.mobileNumber) || !String(user.deliveryAddress ?? "").trim(),
    });
  } catch (error: any) {
    const status = error?.response?.status === 400 ? 401 : 500;
    res.status(status).json({
      success: false,
      message:
        status === 401 ? "Invalid Google token" : "Google sign-in failed",
    });
  }
};

export const getSingleUserDetails: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;

  try {
    const userDetails = await Users.findOne({
      _id: tokenPayload._id,
    }).select(`-otp -otpExpiresAt`);
    if (userDetails) {
      // The hash never leaves the server; the account page only needs to
      // know whether one is set (Google / phone-only accounts have none).
      const { password, ...safeDetails } = userDetails.toObject();
      return res.status(HttpStatusCode.Ok).json({
        success: true,
        message: "User Details retrieve By User id Successful",
        result: {
          ...safeDetails,
          hasPassword: await hasRealPassword(userDetails),
        },
      });
    } else {
      return res.status(HttpStatusCode.NotFound).json({
        success: false,
        message: "No user found with the provided User ID",
      });
    }
  } catch (error) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Internal server error", error });
  }
};

export const getSingleUserDashboardData: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;

  try {
    const orders = await Order.find({ userId: tokenPayload._id });
    const metrics = calculateMetricsForDate(orders);
    const categoriesAndBrandsQuantities =
      calculateCategoryAndBrandQuantities(orders);
    if (orders) {
      return res.status(HttpStatusCode.Ok).json({
        success: true,
        message: "User Details retrieve By User id Successful",
        result: {
          summery: metrics,
          statistics: categoriesAndBrandsQuantities,
        },
      });
    } else {
      return res.status(HttpStatusCode.NotFound).json({
        success: false,
        message: "No user found with the provided User ID",
      });
    }
  } catch (error) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Internal server error", error });
  }
};
export const getSingleUserHeaderDetails: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;

  try {
    const userDetails = await Users.findOne({
      _id: tokenPayload._id,
    }).select(`-password`);

    if (userDetails) {
      const dbUserWishlistCount = await Wishlist.find({
        userId: tokenPayload._id,
      }).count();

      const cartItems = await Cart.find({
        userId: tokenPayload._id,
      }).populate({
        path: "productId",
        select: "price discountPrice", // select necessary fields
      });

      // Calculate total price based on discountPrice if available, else price
      const totalCartPrice = cartItems.reduce((total: number, item: any) => {
        const product = item.productId;
        const price = product?.discountPrice ?? product?.price ?? 0;
        return total + price * item.quantity;
      }, 0);

      return res.status(HttpStatusCode.Ok).json({
        success: true,
        message: "User Header Details retrieve By User id Successful",
        userDetails: userDetails,
        wishlistCount: dbUserWishlistCount,
        cartCount: cartItems?.length ?? 0,
        totalCartPrice: totalCartPrice,
      });
    } else {
      return res.status(HttpStatusCode.NotFound).json({
        success: false,
        message: "No user found with the provided User ID",
      });
    }
  } catch (error) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Internal server error", error });
  }
};

export const verifyUser: RequestHandler = async (req, res) => {
  const { name, email, password } = req.body;
  try {
    const isExist = await Users.findOne({
      $or: [{ email: email }, { mobileNumber: email }, { username: email }],
    });
    if (isExist) {
      if (!(await hasRealPassword(isExist))) {
        return res.status(400).json({
          message:
            isExist.signUpMethod === "google"
              ? "This account uses Google sign-in. Continue with Google instead."
              : "No password is set for this account. Use Forgot password to set one.",
        });
      }
      const passwordMatch = await bcrypt.compare(
        String(password ?? ""),
        isExist.password,
      );
      if (passwordMatch) {
        const token = await generateJWTToken(isExist._id);
        const { password: _hash, otp: _otp, ...safeUser } = isExist.toObject();
        res
          .status(201)
          .json({ message: "User verified", userData: safeUser, token });
      } else {
        res.status(400).json({ message: "Invalid password" });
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


export const updateUserInfo: RequestHandler = async (req, res) => {
  const { tokenPayload } = req.body;
  // Make sure updatedData is an object containing the fields to update
  // Only customer-editable fields: role, wallet points, referral fields,
  // order stats etc. can never be changed from here.
  const updatedData: Record<string, any> = {
    ...pickSelfEditable(req.body),
    // Only the profile keys actually sent come back, so editing an address
    // never clears a saved birthday.
    ...buildProfileFields(req.body),
  };

  if (Object.prototype.hasOwnProperty.call(updatedData, "mobileNumber")) {
    const phone = normaliseBdPhone(updatedData.mobileNumber);
    if (!phone) {
      return res
        .status(HttpStatusCode.BadRequest)
        .json({ success: false, message: BD_PHONE_HINT });
    }
    updatedData.mobileNumber = phone;
  }

  try {
    // `verifyUser` resolves a login against email, mobile number OR username,
    // so letting one account take a value another already holds would break
    // whichever of the two it stops matching. Checked before the write.
    const identityFields = ["email", "mobileNumber", "username"] as const;

    for (const field of identityFields) {
      const value =
        typeof updatedData[field] === "string" ? updatedData[field].trim() : "";
      if (!value) continue;

      const takenBy = await Users.findOne({
        [field]: value,
        _id: { $ne: tokenPayload._id },
      })
        .select("_id")
        .lean();

      if (takenBy) {
        return res.status(HttpStatusCode.Conflict).json({
          success: false,
          message: `This ${
            field === "mobileNumber" ? "mobile number" : field
          } is already in use by another account`,
        });
      }
    }

    const userDetails = await Users.findOneAndUpdate(
      { _id: tokenPayload._id },
      { $set: updatedData },
      { new: true }
    ).select("-password -otp -otpExpiresAt");

    if (userDetails) {
      return res.status(HttpStatusCode.Ok).json({
        success: true,
        message: "User details updated successfully",
        result: userDetails,
      });
    } else {
      return res.status(HttpStatusCode.NotFound).json({
        success: false,
        message: "No user found with the provided User ID",
      });
    }
  } catch (error) {
    return res
      .status(HttpStatusCode.InternalServerError)
      .json({ success: false, message: "Internal server error", error });
  }
};

export const sendOTP: RequestHandler = async (req, res) => {
  const { mobileNumber } = req.body;
  try {
    const isExist = await Users.findOne({
      mobileNumber: mobileNumber,
    }).select("-password");
    if (isExist) {
      const newOtp = randomInt(100000, 1000000).toString();
      await SendMessageToSingleNumber({
        phoneNumber: isExist.mobileNumber,
        message: `Hi ${
          isBengaliText(isExist?.name?.split(" ")[0])
            ? "Sir/Maam"
            : isExist?.name?.split(" ")[0]
        }
Your verification OTP for Bongoboti is ${newOtp}. It will expire in 10 minutes. For support, call 01XXX-XXXXXX. Thank you.`,
        historyMessage: "Customer verification OTP (hidden)",
        userId: isExist._id,
      });
      await Users.findOneAndUpdate(
        { mobileNumber: mobileNumber },
        {
          $set: {
            otp: newOtp,
            otpExpiresAt: new Date(Date.now() + OTP_TTL_MS),
          },
        },
        { new: true },
      ).exec();
      res.status(200).json({ success: true, message: "OTP sent successfully" });
    } else {
      res
        .status(400)
        .json({
          success: false,
          message: "User not found, Please enter a valid mobile number",
        });
    }
  } catch (error: any) {
    res.status(500).json({
      success: false,
      message: "Failed to send OTP",
      error: error.message,
    });
  }
};

export const verifyOTP: RequestHandler = async (req, res) => {
  const { mobileNumber, otp } = req.body;
  // Accounts that never asked for an OTP have otp "" — an empty or malformed
  // code must never match them.
  if (typeof otp !== "string" || !/^\d{6}$/.test(otp.trim()) || !mobileNumber) {
    return res.status(400).json({
      success: false,
      message: "OTP verification failed, Please enter a valid OTP",
    });
  }
  try {
    // Single use: the code is cleared in the same step that accepts it.
    const isExist = await Users.findOneAndUpdate(
      {
        mobileNumber: mobileNumber,
        otp: otp.trim(),
        $or: [{ otpExpiresAt: null }, { otpExpiresAt: { $gt: new Date() } }],
      },
      { $set: { otp: "", otpExpiresAt: null } },
      { new: true },
    ).select("-password -otp -otpExpiresAt");
    if (isExist) {
      const token = await generateJWTToken(isExist._id);
      res.status(200).json({
        success: true,
        message: "OTP verified successfully",
        userDetails: isExist,
        token,
      });
    } else {
      res
        .status(400)
        .json({
          success: false,
          message: "OTP verification failed, Please enter a valid OTP",
        });
    }
  } catch (error: any) {
    res.status(500).json({
      success: false,
      message: "Failed to verify OTP",
      error: error.message,
    });
  }
};


/**
 * Customer password change, always for the logged-in account. Accounts that
 * never had a password (Google / order-created) can set their first one.
 */
export const changeMyPassword: RequestHandler = async (req, res) => {
  const { tokenPayload, oldPassword, newPassword } = req.body;

  if (typeof newPassword !== "string" || newPassword.length < 6) {
    return res.status(400).json({
      success: false,
      message: "New password must be at least 6 characters",
    });
  }

  try {
    const user = await Users.findById(tokenPayload?._id);
    if (!user) {
      return res
        .status(404)
        .json({ success: false, message: "User not found" });
    }

    if (await hasRealPassword(user)) {
      const matches = await bcrypt.compare(String(oldPassword ?? ""), user.password);
      if (!matches) {
        return res
          .status(400)
          .json({ success: false, message: "Current password is incorrect" });
      }
    }

    user.password = await bcrypt.hash(newPassword, 10);
    await user.save();

    return res.status(200).json({
      success: true,
      message: "Password updated successfully",
    });
  } catch (error: any) {
    return res
      .status(500)
      .json({ success: false, message: "Failed to change password" });
  }
};
