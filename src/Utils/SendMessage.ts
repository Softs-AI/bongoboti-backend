import axios from "axios";
import SmsHistory from "../AdminModels/SmsModel";
import { convertBanglaToEnglishNumber, isBengaliText } from "./isBanglaText";
import Users from "../Models/UserModels";
import { loadSmsAccount } from "./smsSettings";

interface MessageData {
  phoneNumber: string;
  message: string;
  userId: string;
  isPromotional?: boolean;
  /** Saved in the SMS history instead of `message`, for texts holding a code. */
  historyMessage?: string;
}

/**
 * The SMS gateway answers HTTP 200 even when it refuses the message: a bad key
 * comes back as {"Status":"109","Text":"Invalid api key/secret key"}. Only
 * Status "0" ("ACCEPTD") means the message was really queued.
 */
export const readGatewayStatus = (response: any): string | undefined => {
  if (!response) return undefined;
  if (typeof response === "object") return String(response.Status);
  try {
    return String(JSON.parse(response).Status);
  } catch {
    return undefined;
  }
};

export const isSmsConfigured = async () => Boolean(await loadSmsAccount());

/** Why a send failed, in words an admin can act on. Undefined when it worked. */
export const describeSmsFailure = async (response: any): Promise<string | undefined> => {
  if (!(await isSmsConfigured())) {
    return "SMS is not set up. A super admin can set it up on the Integration page.";
  }
  const status = readGatewayStatus(response);
  if (status === "0") return undefined;
  if (status === "109") return "The SMS gateway rejected the API key or secret.";
  return "The SMS gateway did not accept the message.";
};

export const SendMessageToSingleNumber = async ({
  phoneNumber,
  message,
  userId,
  isPromotional = false,
  historyMessage,
}: MessageData) => {
  const account = await loadSmsAccount();
  if (!account) {
    console.warn("SMS not sent: SMS is not set up");
    return undefined;
  }

  //convert bangla number into english
  const convertedNumber = isBengaliText(phoneNumber)
    ? convertBanglaToEnglishNumber(phoneNumber)
    : phoneNumber;

  try {
    const response = await axios.get("https://smpp.revesms.com:7790/sendtext", {
      params: {
        apikey: account.apiKey,
        secretkey: account.apiSecret,
        callerID: account.senderId,
        toUser: convertedNumber,
        messageContent: message,
      },
    });
    const newHistory = await SmsHistory.create({
      userDetails: userId,
      mobileNumber: convertedNumber,
      message: historyMessage ?? message,
      status: JSON.stringify(response?.data),
    });

    // ✅ Update user immediately
    if (isPromotional && readGatewayStatus(response?.data) === "0") {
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
  } catch (error: any) {
    // The whole error holds the request, with the key and secret in its address.
    console.error(`SMS not sent (${error?.code ?? error?.name ?? "Error"})`);
  }
};
