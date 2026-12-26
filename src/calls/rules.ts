/** Decisions about confirmation calls, without a database. */

/** Not over yet. Every other status is a result. */
export const ACTIVE_STATUSES = ["STARTING", "PENDING", "DIALING", "RINGING", "ANSWERED", "WAITING_FOR_INPUT"];
/** Past this, a call without a result is taken as lost. */
export const LOST_AFTER_MS = 20 * 60 * 1000;
export const MAX_CALLS = 3;

export interface ConfirmationCall {
  /** Our own id of this attempt; the call engine sends it back. */
  ref: string;
  status: string;
  reason?: string;
  attempts: number;
  /** What the customer was asked to confirm. */
  fingerprint: string;
  at: Date;
}

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
/** Bangladesh has no daylight saving. */
const DHAKA = 6 * HOUR;

/** How long until customers may be called: 0 within the hours. */
export const waitForHours = (now: number, fromHour: number, toHour: number): number => {
  const today = (now + DHAKA) % DAY;
  if (today >= fromHour * HOUR && today < toHour * HOUR) return 0;
  return (fromHour * HOUR - today + DAY) % DAY;
};

export const isActive = (call: Pick<ConfirmationCall, "status" | "at"> | undefined, now = Date.now()) =>
  Boolean(call && ACTIVE_STATUSES.includes(call.status) && now - Number(call.at) < LOST_AFTER_MS);

/** A change here is something the customer has not confirmed yet. */
export const fingerprintOf = (draft: any): string =>
  JSON.stringify([
    draft.phoneNumber,
    draft.totalAmount,
    ...draft.products.map((p: any) => [String(p.productDetails?._id ?? p.productDetails), p.quantity]),
  ]);

/** Why this draft is not called now, or null. `byStaff`: somebody pressed the button. */
export const whyNotCall = (draft: any, byStaff: boolean, now = Date.now()): string | null => {
  const call: ConfirmationCall | undefined = draft.confirmationCall?.ref ? draft.confirmationCall : undefined;
  if (draft.status !== "Pending") return "This order is not pending any more.";
  if (!draft.deliveryAddress) return "The delivery address is missing.";
  if (!(draft.totalAmount > 0)) return "The total is not known yet: it is not clear if the address is in Dhaka.";
  if (isActive(call, now)) return "A call to this customer is on its way already.";
  if (byStaff) return null;
  if (call && call.fingerprint === fingerprintOf(draft)) return "This order was called about already.";
  if (call && call.attempts >= MAX_CALLS) return "This customer was called several times already.";
  return null;
};

/** For the AI: what it may tell the customer about the call. */
export const callForAi = (call: ConfirmationCall | undefined): string => {
  if (!call?.ref) return "";
  if (call.status === "CONFIRMED") return "The customer confirmed it in our automatic call.";
  if (call.status === "CANCELLED") return "The customer cancelled it in our automatic call.";
  if (call.status === "HOLD") return "In our automatic call the customer asked for a person, who will call them.";
  if (isActive(call)) return "Our automatic call to confirm it is on its way.";
  return "Our automatic call did not reach the customer or got no answer. Our team will call.";
};
