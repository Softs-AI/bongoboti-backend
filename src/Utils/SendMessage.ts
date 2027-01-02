import axios from "axios";
import SmsHistory from "../AdminModels/SmsModel";
import { convertBanglaToEnglishNumber, isBengaliText } from "./isBanglaText";
import Users from "../Models/UserModels";
import type { SmsRequest, SmsVerdict } from "./smsProviders";
import { loadSmsAccount, type SmsAccount } from "./smsSettings";

interface MessageData {
  phoneNumber: string;
  message: string;
  userId: string;
  isPromotional?: boolean;
  /** Saved in the SMS history instead of `message`, for texts holding a code. */
  historyMessage?: string;
}

/** What became of a message. */
export type SmsResult = SmsVerdict;

const parseReply = (body: unknown) => {
  if (typeof body !== "string") return body;
  try {
    return JSON.parse(body);
  } catch {
    return body;
  }
};

/** Calls the gateway. A refusal is an answer too, so only a missing answer throws. */
const callGateway = async (request: SmsRequest) => {
  const { status, data } = await axios.request({
    ...request,
    timeout: 20_000,
    // A redirect could lead anywhere, and would lose a POST's fields.
    maxRedirects: 0,
    maxContentLength: 200_000,
    responseType: "text",
    transformResponse: (body) => body,
    validateStatus: () => true,
  });
  return { status, reply: parseReply(data) };
};

/** Gateways repeat the key, or the message with its code, in their reply. Neither may be stored or shown. */
export const cleanReply = (text: string | undefined, { provider, values }: SmsAccount, message: string) => {
  const hidden = [message, JSON.stringify(message).slice(1, -1), ...provider.fields.filter((field) => field.secret).map((field) => values[field.key])];
  let clean = text ?? "";
  for (const part of hidden) if (part) clean = clean.split(part).join("•••");
  return clean.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
};

export const readVerdict = (status: number, reply: unknown, { provider, values }: SmsAccount): SmsVerdict => {
  if (status >= 300 && status < 400) return { outcome: "refused", code: String(status), text: "The gateway has moved to another address." };
  const verdict = provider.read(reply, values);
  if (status < 400) return verdict;
  // An error page is no confirmation, whatever it says.
  if (verdict.outcome === "refused") return verdict;
  return { outcome: status < 500 ? "refused" : "unclear", code: String(status), text: verdict.text };
};

export const isSmsConfigured = async () => Boolean(await loadSmsAccount());

/** Why a send failed, in words an admin can act on. Undefined when it worked. */
export const describeSmsFailure = async (result: SmsResult | undefined): Promise<string | undefined> => {
  if (result?.outcome === "sent") return undefined;
  if (!(await isSmsConfigured())) {
    return "SMS is not set up. A super admin can set it up on the Integration page.";
  }
  if (!result) return "The SMS gateway did not answer.";
  const reason = [result.text, result.code ? `(code ${result.code})` : ""].filter(Boolean).join(" ");
  return result.outcome === "refused"
    ? `The SMS gateway refused the message${reason ? `: ${reason}` : "."}`
    : `The SMS gateway did not confirm the message${reason ? `: ${reason}` : "."}`;
};

/** The balance the gateway reports. Null when it has none to give. */
export const smsBalance = async (): Promise<number | null> => {
  const account = await loadSmsAccount();
  const balance = account?.provider.balance;
  if (!account || !balance) return null;
  try {
    const { status, reply } = await callGateway(balance.request(account.values));
    if (status >= 300) return null;
    const found = /-?\d[\d,]*(\.\d+)?/.exec(String(balance.read(reply) ?? ""));
    return found ? Number(found[0].replace(/,/g, "")) : null;
  } catch {
    return null;
  }
};

export const SendMessageToSingleNumber = async ({
  phoneNumber,
  message,
  userId,
  isPromotional = false,
  historyMessage,
}: MessageData): Promise<SmsResult | undefined> => {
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
    const { status, reply } = await callGateway(account.provider.send(account.values, convertedNumber, message, Boolean(historyMessage)));
    const verdict = readVerdict(status, reply, account);
    // An answer nobody expected is shown as it is, so an admin can see what the gateway said.
    const said = verdict.text ?? (verdict.outcome === "sent" ? "" : typeof reply === "string" ? reply : JSON.stringify(reply));
    const result: SmsResult = { ...verdict, text: cleanReply(said, account, message) };
    const newHistory = await SmsHistory.create({
      userDetails: userId,
      mobileNumber: convertedNumber,
      message: historyMessage ?? message,
      // The names the SMS panel reads.
      status: JSON.stringify({
        Status: result.outcome === "sent" ? "0" : (result.code ?? result.outcome),
        Text: result.outcome === "sent" ? "Sent" : result.text || (result.outcome === "refused" ? "Refused" : "Not confirmed"),
        Message_ID: result.messageId,
        Gateway: account.provider.label,
      }),
    });

    // ✅ Update user immediately
    if (isPromotional && result.outcome === "sent") {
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
    return result;
  } catch (error: any) {
    // The whole error holds the request, with the key and secret in its address.
    console.error(`SMS not sent (${error?.code ?? error?.name ?? "Error"})`);
  }
};
