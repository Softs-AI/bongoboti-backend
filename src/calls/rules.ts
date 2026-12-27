/** Decisions about confirmation calls, without a database. */
import { DELIVERY_CHARGES } from "../Utils/deliveryCharges";

/** Not over yet. Every other status is a result. */
export const ACTIVE_STATUSES = ["STARTING", "PENDING", "DIALING", "RINGING", "ANSWERED", "WAITING_FOR_INPUT"];
const MINUTE = 60 * 1000;
/** Past this, a call that got no further is taken as lost. */
const lostAfter = (status: string) => {
  // The request to the call engine is answered within 20 seconds.
  if (status === "STARTING") return 2 * MINUTE;
  // It may wait there for a free line.
  return status === "PENDING" ? 20 * MINUTE : 6 * MINUTE;
};
export const MAX_CALLS = 3;
/** With those the customer asked for. Anybody can type any number, so there is an end to it. */
export const MAX_ASKED_CALLS = 6;
export const NOT_SENT = "The server restarted before the call went out.";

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

const clock = (hour: number) => `${hour % 12 || 12} ${hour % 24 < 12 ? "AM" : "PM"}`;

/** "2026-12-27 17:30" in Bangladesh, else NaN. */
const dhakaTime = (time: unknown): number => {
  const [, day, hour, minute] = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})/.exec(String(time ?? "")) ?? [];
  return day ? Date.parse(`${day}T${hour}:${minute}:00+06:00`) : NaN;
};

/** The moment a customer asked to be called, or what is wrong with it. `until`: the end, when they gave a range. */
export const callbackTime = (time: unknown, until: unknown, now: number, fromHour: number, toHour: number): Date | { problem: string } => {
  const from = time === "now" ? now : dhakaTime(time);
  // In the middle of their range: now.
  const at = from < now && dhakaTime(until) > now ? now : from;
  if (Number.isNaN(at)) return { problem: "Give the time as YYYY-MM-DD HH:MM, in Bangladesh time." };
  if (at < now - 15 * MINUTE) return { problem: "That time is over. Ask the customer for another one." };
  if (at > now + 7 * DAY) return { problem: "That is more than a week away. Ask the customer for an earlier time." };
  const when = Math.max(at, now);
  if (waitForHours(when, fromHour, toHour) > 0) return { problem: `We call only between ${clock(fromHour)} and ${clock(toHour)}. Tell the customer, and ask for a time between them.` };
  return new Date(when);
};

/** "Sun, 27 Dec, 5:30 PM", in Bangladesh. */
export const spokenTime = (at: Date): string =>
  at.toLocaleString("en-US", { timeZone: "Asia/Dhaka", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export const isActive = (call: Pick<ConfirmationCall, "status" | "at"> | undefined, now = Date.now()) =>
  Boolean(call && ACTIVE_STATUSES.includes(call.status) && now - Number(call.at) < lostAfter(call.status));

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

/** The same for a placed order. `retries`: how often it is called again when nobody answers. */
export const whyNotCallOrder = (order: any, byStaff: boolean, retries = 0, now = Date.now()): string | null => {
  const call: ConfirmationCall | undefined = order.confirmationCall?.ref ? order.confirmationCall : undefined;
  if (order.orderStatus !== "Pending") return "This order is not pending any more.";
  if (!(order.dueAmount > 0)) return "There is nothing left to pay on this order, and the call asks about cash on delivery.";
  if (isActive(call, now)) return "A call to this customer is on its way already.";
  if (!byStaff && call && !(isMissed(call.status) && call.attempts <= retries)) return "This order was called about already.";
  return null;
};

/** What the voice reads out. A placed order keeps the name on the line; a draft points to the product, which may be deleted. */
export const spokenItems = (products: any[]): string[] =>
  products
    .map((p) => ({ name: p.productDetails?.name ?? p.name, quantity: p.quantity }))
    .filter((p) => p.name)
    .map((p) => (p.quantity > 1 ? `${p.quantity.toLocaleString("bn-BD")}টি ${p.name}` : p.name));

/** The lines of the order the customer agreed to, or why it is no longer the same order. */
export const orderFromDraft = (
  draft: any,
): { products: { productId: string; quantity: number }[]; delivery: string } | { problem: string } => {
  if (!draft.products?.length || draft.products.some((p: any) => !p.productDetails?._id)) return { problem: "A product was deleted." };
  const gone = draft.products.find((p: any) => !p.productDetails.isAvailable);
  if (gone) return { problem: `${gone.productDetails.name} is out of stock.` };
  const subtotal = draft.products.reduce((sum: number, p: any) => sum + p.productDetails.discountPrice * p.quantity, 0);
  const charge = draft.totalAmount - subtotal;
  if (charge !== DELIVERY_CHARGES.insideDhaka && charge !== DELIVERY_CHARGES.outsideDhaka) {
    return { problem: `The prices changed: the customer agreed to ${draft.totalAmount} BDT.` };
  }
  return {
    products: draft.products.map((p: any) => ({ productId: String(p.productDetails._id), quantity: p.quantity })),
    delivery: charge === DELIVERY_CHARGES.insideDhaka ? "inside dhaka" : "outside dhaka",
  };
};

/** The phone rang or was answered, but the customer chose nothing. */
const MISSED = ["NO_ANSWER", "REJECTED", "UNREACHABLE", "NO_INPUT", "HUNG_UP", "INVALID_INPUT"];
export const isMissed = (status?: string) => MISSED.includes(status ?? "");

/** The call did not get an answer out of the customer, so they may give it in the chat. */
export const mayConfirmInChat = (status?: string) => isMissed(status) || status === "FAILED";

/** For the AI: what it may tell the customer about the call. */
export const callForAi = (call: ConfirmationCall | undefined): string => {
  if (!call?.ref) return "";
  if (call.status === "CONFIRMED") return "The customer confirmed it in our automatic call.";
  if (call.status === "CONFIRMED_CHAT") return "The customer confirmed it here in Messenger.";
  if (call.status === "CANCELLED") return "The customer cancelled it in our automatic call.";
  if (call.status === "HOLD") return "In our automatic call the customer asked for a person, who will call them.";
  if (isActive(call)) return "Our automatic call to confirm it is on its way.";
  if (mayConfirmInChat(call.status)) {
    return `Our automatic call ${isMissed(call.status) ? "got no answer" : "could not be made"}, so the customer may confirm here instead: when they clearly say that this order is right, call confirm_order. If they say when a call suits them instead, or why they missed it, use call_later.`;
  }
  return "Our automatic call did not work. Our team will call.";
};
