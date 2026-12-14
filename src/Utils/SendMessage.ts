import axios from "axios";
import {
  SMS_PANEL_API_KEY,
  SMS_PANEL_API_SECRET,
  SMS_PANEL_SENDER_ID,
} from "../Config";
import SmsHistory from "../AdminModels/SmsModel";
import { convertBanglaToEnglishNumber, isBengaliText } from "./isBanglaText";
import Users from "../Models/UserModels";

interface MessageData {
  phoneNumber: string;
  message: string;
  userId: string;
  isPromotional?: boolean;
}
export const SendMessageToSingleNumber = async ({
  phoneNumber,
  message,
  userId,
  isPromotional = false,
}: MessageData) => {
  //convert bangla number into english
  const convertedNumber = isBengaliText(phoneNumber)
    ? convertBanglaToEnglishNumber(phoneNumber)
    : phoneNumber;

  try {
    const response = await axios.get("https://smpp.revesms.com:7790/sendtext", {
      params: {
        apikey: SMS_PANEL_API_KEY,
        secretkey: SMS_PANEL_API_SECRET,
        callerID: SMS_PANEL_SENDER_ID,
        toUser: convertedNumber,
        messageContent: message,
      },
    });
    const newHistory = await SmsHistory.create({
      userDetails: userId,
      mobileNumber: convertedNumber,
      message,
      status: JSON.stringify(response?.data),
    });

    // ✅ Update user immediately
    if (isPromotional) {
      await Users.updateOne(
        { mobileNumber: phoneNumber },
        {
          $set: {
            lastPromotionalMessageSentAt: new Date(),
            lastPromotionalMessage: newHistory._id,
          },
        },
      );
    }
    return response.data;
  } catch (error) {
    console.log(error);
  }
};
