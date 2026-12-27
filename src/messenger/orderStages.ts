/** Where an order is, and how the customer is told. Decisions only, without a database. */

export type Stage =
  | "placed" | "confirmed" | "paid" | "packaging" | "booked" | "sent" | "hub" | "transit" | "near" | "out" | "delivered"
  | "held" | "failed" | "returned" | "cancelled" | "refunded";

/** The usual way of a parcel. A late report of an earlier place is not told. */
const WAY: Stage[] = ["placed", "confirmed", "paid", "packaging", "booked", "sent", "hub", "transit", "near", "out", "delivered"];

/** The shop's own statuses, and those from the POS. Others say nothing to a customer. */
const BY_STATUS: Record<string, Stage> = {
  Pending: "placed",
  Confirmed: "confirmed",
  "Payment Received": "paid",
  Packaging: "packaging",
  "Ready For Shipment": "packaging",
  "Tracking Id Added": "booked",
  Booked: "booked",
  "Parcel Sent": "sent",
  "In Courier": "transit",
  "Assign For Delivery": "out",
  Delivered: "delivered",
  Completed: "delivered",
  "On Hold": "held",
  "Delivery Failed": "failed",
  Return: "returned",
  "Paid Return": "returned",
  Cancelled: "cancelled",
  Refunded: "refunded",
};

/** Bad news first: "delivery failed" also has the word delivery. */
const BY_COURIER: [RegExp, Stage | undefined][] = [
  // Staff speak to the customer about what came back.
  [/partial/i, undefined],
  [/return/i, "returned"],
  [/(delivery|deliver).{0,12}(fail|cancel)|fail.{0,12}deliver|not delivered|undelivered/i, "failed"],
  [/hold/i, "held"],
  [/(assigned|out) for delivery|delivery.in.progress/i, "out"],
  [/(?<!(be|for|not|to) )\bdelivered\b/i, "delivered"],
  [/last.mile|(delivery|destination) hub|ready for delivery/i, "near"],
  [/in.transit|on the way/i, "transit"],
  [/sorting|warehouse|\bhub\b/i, "hub"],
  [/pick(ed|up (done|completed|successful))/i, "sent"],
];

/** The couriers' webhooks write "Carrybee: ..." and "RedX: ..." into the tracking history, with details after a dash. */
const courierStage = (history: { message?: string }[]): Stage | undefined => {
  const last = [...history].reverse().find((h) => /^(Carrybee|RedX): /.test(h?.message ?? ""));
  const said = last?.message?.replace(/^\w+: /, "").split(" — ")[0] ?? "";
  return BY_COURIER.find(([words]) => words.test(said))?.[1];
};

/** Undefined: nothing a customer has to know. */
export const stageOf = (order: { orderStatus?: string; trackingHistory?: { message?: string }[] }): Stage | undefined => {
  const stage = BY_STATUS[order.orderStatus ?? ""];
  // The shop settles the end of an order by hand, so the courier often knows it first.
  return stage === "booked" || stage === "sent" ? (courierStage(order.trackingHistory ?? []) ?? stage) : stage;
};

/** Each stage is told once, and only forward. */
export const isNews = (stage: Stage, told: string[]): boolean => {
  if (told.includes(stage)) return false;
  const at = WAY.indexOf(stage);
  return at < 0 || !told.some((t) => WAY.indexOf(t as Stage) > at);
};

export interface Words {
  text: string;
  latin: string;
}

/** After "order <number>". Also the wording of the templates that Meta approves, so they hold nothing that varies. */
const SAY: Record<Stage, Words> = {
  placed: { text: "আমরা পেয়েছি। কনফার্ম হলে এখানেই জানিয়ে দেব।", latin: "amra peyechi. Confirm hole ekhanei janiye debo." },
  confirmed: { text: "কনফার্ম হয়েছে। এখন প্যাকেট করার প্রস্তুতি চলছে।", latin: "confirm hoyeche. Ekhon packet korar prostuti cholche." },
  paid: { text: "এর পেমেন্ট আমরা পেয়েছি। ধন্যবাদ!", latin: "er payment amra peyechi. Dhonnobad!" },
  packaging: { text: "এখন প্যাকেট করা হচ্ছে।", latin: "ekhon packet kora hocche." },
  booked: { text: "কুরিয়ারে বুক করা হয়েছে। পার্সেল রওনা হলে জানাব।", latin: "courier e book kora hoyeche. Parcel rowna hole janabo." },
  sent: { text: "কুরিয়ারের হাতে দেওয়া হয়েছে। পার্সেল রওনা হয়েছে।", latin: "courier er hate deya hoyeche. Parcel rowna hoyeche." },
  hub: { text: "এখন কুরিয়ারের হাবে আছে। সেখান থেকে আপনার এলাকার দিকে যাবে।", latin: "ekhon courier er hub e ache. Shekhan theke apnar elakar dike jabe." },
  transit: { text: "এখন পথে আছে, আপনার এলাকার দিকে যাচ্ছে।", latin: "ekhon pothe ache, apnar elakar dike jacche." },
  near: { text: "আপনার এলাকার কুরিয়ার হাবে পৌঁছেছে।", latin: "apnar elakar courier hub e pouchheche." },
  out: { text: "ডেলিভারির জন্য বের হয়েছে। ফোনটা খেয়াল রাখবেন, ডেলিভারিম্যান কল দিতে পারেন।", latin: "delivery-r jonno ber hoyeche. Phone ta kheyal rakhben, deliveryman call dite paren." },
  delivered: { text: "ডেলিভারি হয়েছে। আমাদের সাথে থাকার জন্য ধন্যবাদ! কোনো সমস্যা থাকলে এখানে লিখুন।", latin: "delivery hoyeche. Amader shathe thakar jonno dhonnobad! Kono shomossha thakle ekhane likhun." },
  held: { text: "আপাতত আটকে আছে। কিছু জানার থাকলে এখানে লিখুন।", latin: "apatoto atke ache. Kichu janar thakle ekhane likhun." },
  failed: { text: "ডেলিভারি করা যায়নি। আবার নিতে চাইলে এখানে লিখুন।", latin: "delivery kora jay nai. Abar nite chaile ekhane likhun." },
  returned: { text: "ফেরত আসছে। কোনো ভুল হয়ে থাকলে এখানে লিখুন।", latin: "ferot ashche. Kono bhul hoye thakle ekhane likhun." },
  cancelled: { text: "বাতিল করা হয়েছে। ভুল হয়ে থাকলে এখানে লিখুন।", latin: "batil kora hoyeche. Bhul hoye thakle ekhane likhun." },
  refunded: { text: "এর টাকা ফেরত দেওয়া হয়েছে।", latin: "er taka ferot deya hoyeche." },
};

export const STAGES = Object.keys(SAY) as Stage[];

export const wordsFor = (
  stage: Stage,
  order: { orderId: string; bookedCourier?: string; courierTracking?: string; courierTrackingUrl?: string },
): Words => {
  const { text, latin } = SAY[stage];
  const parcel = stage === "booked" || stage === "sent";
  const code = parcel && order.courierTracking ? order.courierTracking : "";
  const courier = order.bookedCourier ? `${order.bookedCourier}, ` : "";
  const link = parcel && /^https:\/\//.test(order.courierTrackingUrl ?? "") ? `\n${order.courierTrackingUrl}` : "";
  return {
    text: `আপনার অর্ডার ${order.orderId} ${text}${code ? `\nট্র্যাকিং: ${courier}${code}` : ""}${link}`,
    latin: `Apnar order ${order.orderId} ${latin}${code ? `\nTracking: ${courier}${code}` : ""}${link}`,
  };
};

/** What Meta approves for messages after 24 hours. A new wording needs a new number. */
export const templateFor = (stage: Stage) => ({
  name: `bongoboti_order_${stage}_v1`,
  language: "bn",
  text: `আপনার অর্ডার {{1}} ${SAY[stage].text}`,
});

/** How long the call lasted, in words. Empty when nobody answered or the engine did not say. */
export const talkTime = (answeredAt: Date | undefined, now = Date.now()): Words => {
  const seconds = answeredAt ? Math.round((now - Number(answeredAt)) / 1000) : 0;
  if (seconds < 5 || seconds > 60 * 60) return { text: "", latin: "" };
  const [n, bn, la] = seconds < 60 ? [seconds, "সেকেন্ড", "second"] : [Math.round(seconds / 60), "মিনিট", "minute"];
  return { text: ` কলে প্রায় ${n.toLocaleString("bn-BD")} ${bn} কথা হয়েছে।`, latin: ` Call e pray ${n} ${la} kotha hoyeche.` };
};
