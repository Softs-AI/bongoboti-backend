import type { Stage, Words } from "./orderStages";

/** An order as a receipt for Messenger, from our own figures. Decisions only, without a database. */

export interface ReceiptLine {
  name: string;
  quantity: number;
  /** For one, before any discount. */
  price: number;
}

export interface Receipt {
  /** Missing until the order is confirmed. */
  orderId?: string;
  lines: ReceiptLine[];
  /** What was taken off, by kind. */
  discount: number;
  adminDiscount: number;
  offerDiscount: number;
  couponDiscount: number;
  referralDiscount: number;
  points: number;
  delivery: number;
  total: number;
  paid: number;
  name: string;
  phoneNumber: string;
  address: string;
}

const RULE = "━━━━━━━━━━━━";
const taka = (amount: number) => `৳${Math.round(amount).toLocaleString("en-US")}`;
const num = (value: unknown) => Number(value) || 0;

const STATUS: Record<Stage, [bangla: string, latin: string]> = {
  placed: ["পেন্ডিং", "Pending"],
  confirmed: ["কনফার্ম", "Confirmed"],
  paid: ["পেমেন্ট পাওয়া গেছে", "Payment peyechi"],
  packaging: ["প্যাকেট হচ্ছে", "Packet hocche"],
  booked: ["কুরিয়ারে বুক", "Courier e book"],
  sent: ["কুরিয়ারের হাতে", "Courier er hate"],
  hub: ["কুরিয়ারের হাবে", "Courier er hub e"],
  transit: ["পথে আছে", "Pothe ache"],
  near: ["আপনার এলাকার হাবে", "Apnar elakar hub e"],
  out: ["ডেলিভারির জন্য বের হয়েছে", "Delivery-r jonno ber hoyeche"],
  delivered: ["ডেলিভারি সম্পন্ন", "Delivery hoyeche"],
  held: ["আটকে আছে", "Atke ache"],
  failed: ["ডেলিভারি হয়নি", "Delivery hoy nai"],
  returned: ["ফেরত আসছে", "Ferot ashche"],
  cancelled: ["বাতিল", "Batil"],
  refunded: ["টাকা ফেরত", "Taka ferot"],
};

/** At these the customer sees the whole receipt; later ones only say what moved. */
const FULL: Stage[] = ["placed", "confirmed", "paid"];

/** "Pending → Confirmed". Without the earlier one when we never told or saw it. */
const statusLine = (stage: Stage, told: string[], i: 0 | 1): string => {
  const before = [...told].reverse().find((t) => t !== stage && t in STATUS) ?? (stage === "confirmed" ? "placed" : undefined);
  return `${before ? `${STATUS[before as Stage][i]} → ` : ""}${STATUS[stage][i]}`;
};

export const receiptOfOrder = (order: any): Receipt => ({
  orderId: order.orderId,
  lines: (order.products ?? []).map((p: any) => ({
    name: p.variantLabel ? `${p.name} (${p.variantLabel})` : p.name,
    quantity: num(p.quantity),
    price: num(p.price),
  })),
  discount: num(order.discount),
  adminDiscount: num(order.adminDiscount),
  offerDiscount: num(order.offerDiscount),
  couponDiscount: num(order.couponDiscount),
  referralDiscount: num(order.referralDiscount),
  points: num(order.pointsRedeemed),
  delivery: num(order.deliveryCharge),
  total: num(order.totalAmount),
  paid: num(order.paidAmount),
  name: order.name ?? "",
  phoneNumber: order.phoneNumber ?? "",
  address: order.deliveryAddress ?? "",
});

/** What the customer pays for one product, as the checkout counts it. */
export const receiptOfDraft = (
  draft: { name: string; phoneNumber: string; deliveryAddress: string },
  lines: { product: { name: string; price?: number; discountPrice?: number }; quantity: number }[],
  total: number,
): Receipt => {
  const priced = lines.map(({ product, quantity }) => {
    const pays = num(product.discountPrice) || num(product.price);
    return { name: product.name, quantity, price: Math.max(num(product.price), pays), pays };
  });
  const goods = priced.reduce((sum, l) => sum + l.pays * l.quantity, 0);
  return {
    lines: priced.map(({ name, quantity, price }) => ({ name, quantity, price })),
    discount: priced.reduce((sum, l) => sum + (l.price - l.pays) * l.quantity, 0),
    adminDiscount: 0,
    offerDiscount: 0,
    couponDiscount: 0,
    referralDiscount: 0,
    points: 0,
    delivery: total - goods,
    total,
    paid: 0,
    name: draft.name,
    phoneNumber: draft.phoneNumber,
    address: draft.deliveryAddress,
  };
};

const goodsOf = (r: Receipt) => r.lines.reduce((sum, l) => sum + l.price * l.quantity, 0);

/** Every sum the customer may ask about. Null when the parts do not make the total: then only the total is sure. */
export const partsOf = (r: Receipt): { label: [string, string]; amount: number }[] | null => {
  const goods = goodsOf(r);
  const off: { label: [string, string]; amount: number }[] = [
    { label: ["ডিসকাউন্ট", "Discount"], amount: r.discount },
    { label: ["অফার ছাড়", "Offer discount"], amount: r.offerDiscount },
    { label: ["কুপন ছাড়", "Coupon discount"], amount: r.couponDiscount },
    { label: ["রেফারেল ছাড়", "Referral discount"], amount: r.referralDiscount },
    { label: ["পয়েন্ট ব্যবহার", "Points"], amount: r.points },
    { label: ["স্পেশাল ছাড়", "Special discount"], amount: r.adminDiscount },
  ];
  const sum = goods - off.reduce((all, o) => all + o.amount, 0) + r.delivery;
  if (Math.abs(sum - r.total) >= 1) return null;
  return [
    { label: ["পণ্যের দাম", "Product er dam"], amount: goods },
    ...off.filter((o) => o.amount > 0).map((o) => ({ ...o, amount: -o.amount })),
    { label: ["ডেলিভারি চার্জ", "Delivery charge"], amount: r.delivery },
  ];
};

const itemLines = (r: Receipt, withPrices: boolean) =>
  r.lines.map((l, n) => `${n + 1}. ${l.name}${withPrices ? `\n    ${taka(l.price)} × ${l.quantity} = ${taka(l.price * l.quantity)}` : ` × ${l.quantity}`}`);

const fullReceipt = (r: Receipt, head: string[], i: 0 | 1, showPaid = true): string => {
  const say = (bangla: string, latin: string) => (i ? latin : bangla);
  const parts = partsOf(r);
  const money = (parts ?? []).map(({ label, amount }) =>
    `${label[i]}: ${amount < 0 ? `-${taka(-amount)}` : amount || label[1] !== "Delivery charge" ? taka(amount) : say("ফ্রি", "Free")}`);
  return [
    ...head,
    RULE,
    ...itemLines(r, Boolean(parts)),
    RULE,
    ...money,
    `${say("সর্বমোট", "Shorbomot")}: ${taka(r.total)}`,
    ...(showPaid ? [`${say("পরিশোধ করেছেন", "Paid")}: ${taka(r.paid)}`, `${say("বাকি", "Baki")}: ${taka(Math.max(0, r.total - r.paid))}`] : []),
    RULE,
    `${say("নাম", "Naam")}: ${r.name}`,
    `${say("মোবাইল", "Mobile")}: ${r.phoneNumber}`,
    `${say("ঠিকানা", "Thikana")}: ${r.address}`,
  ].join("\n");
};

const both = (make: (i: 0 | 1) => string): Words => ({ text: make(0), latin: make(1) });

/** Before there is an order: what the customer is about to agree to. */
export const draftReceipt = (r: Receipt): Words =>
  both((i) =>
    fullReceipt(
      r,
      i
        ? ["🧾 Order er hishab", "Obostha: confirm kora baki", "Order number: confirm hole paben"]
        : ["🧾 অর্ডারের হিসাব", "অবস্থা: কনফার্ম করা বাকি", "অর্ডার নম্বর: কনফার্ম হলে পাবেন"],
      i,
    ));

/** Goes above the sentence that says what happened. `told`: the stages the customer knows of. */
export const stageReceipt = (stage: Stage, order: any, told: string[] = []): Words => {
  const r = receiptOfOrder(order);
  return both((i) => {
    const head = [
      i ? "🧾 Order receipt" : "🧾 অর্ডার রিসিট",
      `${i ? "Order number" : "অর্ডার নম্বর"}: ${r.orderId}`,
      `${i ? "Obostha" : "অবস্থা"}: ${statusLine(stage, told, i)}`,
    ];
    // Staff may set "Payment Received" without writing the amount down.
    if (FULL.includes(stage)) return fullReceipt(r, head, i, stage !== "paid" || r.paid > 0);
    return [i ? "📦 Order update" : "📦 অর্ডার আপডেট", ...head.slice(1), RULE, ...itemLines(r, false), `${i ? "Shorbomot" : "সর্বমোট"}: ${taka(r.total)}`, RULE].join("\n");
  });
};

/** Asked while something can still be changed. */
export const CHECK_DETAILS: Words = {
  text: "নাম, মোবাইল নম্বর, ঠিকানা আর অর্ডার, সব ঠিক আছে তো? কিছু ভুল থাকলে এখানে লিখে দিন।",
  latin: "Naam, mobile number, thikana ar order, shob thik ache to? Kichu bhul thakle ekhane likhe din.",
};

/** The receipt, then the sentence, then the question where it is still of use. */
export const stageMessage = (stage: Stage, order: any, told: string[], words: Words): Words => {
  const receipt = stageReceipt(stage, order, told);
  const ask = stage === "placed" || stage === "confirmed";
  return {
    text: [receipt.text, words.text, ...(ask ? [CHECK_DETAILS.text] : [])].join("\n\n"),
    latin: [receipt.latin, words.latin, ...(ask ? [CHECK_DETAILS.latin] : [])].join("\n\n"),
  };
};

/** For the AI, so it can answer "how much discount did I get" without working anything out. */
export const moneyForAi = (order: any): string => {
  const r = receiptOfOrder(order);
  const parts = partsOf(r);
  if (!parts) return "";
  // Models take one discount for another unless the missing ones are named too.
  const none = [["coupon", r.couponDiscount], ["offer", r.offerDiscount], ["referral", r.referralDiscount], ["special", r.adminDiscount]].filter(([, amount]) => !amount).map(([kind]) => kind);
  const off = goodsOf(r) + r.delivery - r.total;
  // What the courier collected is not written into the order.
  const settled = ["Delivered", "Completed"].includes(order.orderStatus);
  return `${parts.map(({ label, amount }) => `${label[1] === "Product er dam" ? "Products before discount" : label[1]} ${amount}`).join(", ")}, total ${r.total}${settled ? "" : `, paid ${r.paid}, due ${Math.max(0, r.total - r.paid)}`} BDT. All discounts together ${off} BDT.${none.length ? ` No ${none.join(", no ")} discount.` : ""}`;
};

/** The fields of an order that a receipt needs. */
export const RECEIPT_FIELDS =
  "orderId name phoneNumber deliveryAddress products discount adminDiscount offerDiscount couponDiscount referralDiscount pointsRedeemed deliveryCharge totalAmount paidAmount";
