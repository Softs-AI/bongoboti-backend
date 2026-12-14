import axios from "axios";
import { POS_API_KEY, POS_BASE_URL } from "../Config";

/**
 * Records a confirmed advance payment in Retail Pilot, against the draft
 * order the website order was sent as (POST /v1/draft-order-payments).
 *
 * Retail Pilot only accepts payments on drafts that are CREATED or
 * CONFIRMED; a held, converted or cancelled draft is rejected with a 400,
 * which comes back here as a failure with Retail Pilot's message.
 */

/** Our advance payment methods → Retail Pilot's tender types. */
const METHOD_MAP: Record<string, string> = {
  bkash: "BKASH",
  nagad: "NAGAD",
  bank: "BANK_TRANSFER",
};

export type PosPaymentResult =
  | { status: "synced"; paymentId: string; message: string }
  | { status: "skipped" | "failed"; paymentId: null; message: string };

const errorMessage = (error: any) => {
  const message = error?.response?.data?.message;
  if (Array.isArray(message)) return message.join(", ");
  return (
    message ||
    error?.response?.statusText ||
    error?.message ||
    "Unknown error from Retail Pilot"
  );
};

export const recordAdvancePaymentInRetailPilot = async ({
  draftOrderId,
  orderId,
  amount,
  paymentMethod,
  accountNumber,
  transactionId,
}: {
  draftOrderId?: string | null;
  orderId: string;
  amount: number;
  paymentMethod: string;
  accountNumber?: string;
  transactionId?: string;
}): Promise<PosPaymentResult> => {
  if (!POS_BASE_URL || !POS_API_KEY) {
    return {
      status: "skipped",
      paymentId: null,
      message: "Retail Pilot is not configured on this server",
    };
  }
  if (!draftOrderId) {
    return {
      status: "skipped",
      paymentId: null,
      message:
        "Order has no Retail Pilot draft order id yet (not sent to POS, or sent before draft ids were stored)",
    };
  }

  try {
    const { data } = await axios.post(
      `${POS_BASE_URL}/draft-order-payments`,
      {
        draftOrderId,
        amount: Number(amount),
        method: METHOD_MAP[paymentMethod] ?? "OTHER",
        transactionId: transactionId || undefined,
        reference: accountNumber ? `Paid from ${accountNumber}` : undefined,
        notes: `Advance payment for ${orderId}, confirmed in Bongoboti admin`,
      },
      {
        headers: {
          "X-API-Key": POS_API_KEY,
          "Content-Type": "application/json",
        },
        timeout: 15000,
      },
    );
    return {
      status: "synced",
      paymentId: String(data?.id ?? ""),
      message: `Recorded in Retail Pilot (paid ${data?.paidAmount ?? "?"}, due ${data?.dueAmount ?? "?"})`,
    };
  } catch (error: any) {
    console.error(
      "Retail Pilot draft order payment failed:",
      error?.response?.data || error?.message,
    );
    return { status: "failed", paymentId: null, message: errorMessage(error) };
  }
};
