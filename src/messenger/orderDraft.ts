import { isValidObjectId } from "mongoose";
import IncompleteOrders from "../AdminModels/IncompleteOrderModel";
import MessengerConversation from "../AdminModels/MessengerConversationModel";
import Order from "../Models/OrderModel";
import Product from "../Models/ProductsModel";
import { DELIVERY_CHARGES } from "../Utils/deliveryCharges";
import { normaliseBdPhone } from "../Utils/phoneNumber";
import { callForAi, spokenTime } from "../calls/rules";
import { activityItems, noteActivity } from "./activity";
import { isInsideDhaka } from "./place";
import type { ToolOutcome } from "../Utils/catalogueTools";
import type { OrderCard } from "./metaApi";
import type { Words } from "./orderStages";
import { draftReceipt, moneyForAi, RECEIPT_FIELDS, receiptOfDraft } from "./receipt";

const MAX_QUANTITY = 20;
const RECENT_ORDER_MS = 3 * 24 * 60 * 60 * 1000;
export const DRAFT_PREFIX = "messenger-";

export interface DraftProduct {
  _id: string;
  name: string;
  price: number;
  discountPrice: number;
  isAvailable: boolean;
  id?: string;
  slug?: string;
  mainImageUrl?: string;
}

export interface Draft {
  name: string;
  phoneNumber: string;
  deliveryAddress: string;
  products: { productDetails: string; quantity: number }[];
  note: string;
}

type Checked = { ok: true; draft: Draft; subtotal: number } | { ok: false; problem: string };

/** The drafts live in the shop's Incomplete Orders list under this id. */
export const draftSessionId = (conversationId: string) => `${DRAFT_PREFIX}${conversationId}`;

const clean = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const latinDigits = (value: string) => value.replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x09e6));

type Priced =
  | { ok: true; lines: { product: DraftProduct; quantity: number }[]; subtotal: number }
  | { ok: false; problem: string };

const priceItems = (value: unknown, products: Map<string, DraftProduct>): Priced => {
  const no = (problem: string): Priced => ({ ok: false, problem });
  const items: any[] = Array.isArray(value) ? value : [];
  if (!items.length) return no("No product was given.");

  const quantities = new Map<string, number>();
  for (const item of items) {
    const id = String(item?.product_id ?? "");
    const product = products.get(id);
    if (!product) return no(`There is no product with id "${id}". Search again.`);
    if (!product.isAvailable) return no(`${product.name} is out of stock.`);
    if (!Number.isInteger(item.quantity) || item.quantity < 1) return no("The quantity must be a whole number from 1 to 20.");
    const quantity = (quantities.get(id) ?? 0) + item.quantity;
    if (quantity > MAX_QUANTITY) return no("The quantity must be a whole number from 1 to 20.");
    quantities.set(id, quantity);
  }
  const lines = [...quantities].map(([id, quantity]) => ({ product: products.get(id)!, quantity }));
  const subtotal = lines.reduce((sum, l) => sum + (l.product.discountPrice || l.product.price) * l.quantity, 0);
  return { ok: true, lines, subtotal };
};

export const checkDraft = (input: any, products: Map<string, DraftProduct>): Checked => {
  const no = (problem: string): Checked => ({ ok: false, problem });
  const name = clean(input?.name, 100);
  const phoneNumber = normaliseBdPhone(latinDigits(clean(input?.phone, 40)));
  const deliveryAddress = clean(input?.address, 500);
  if (!name) return no("The customer's name is missing.");
  if (!phoneNumber) return no("The mobile number is not a valid 11-digit Bangladeshi number.");
  const priced = priceItems(input?.items, products);
  if (!priced.ok) return priced;
  return {
    ok: true,
    draft: {
      name,
      phoneNumber,
      deliveryAddress,
      products: priced.lines.map((l) => ({ productDetails: l.product._id, quantity: l.quantity })),
      note: clean(input?.note, 500),
    },
    subtotal: priced.subtotal,
  };
};

const DELIVERY = `Delivery charge: ${DELIVERY_CHARGES.insideDhaka} BDT inside Dhaka, ${DELIVERY_CHARGES.outsideDhaka} BDT outside Dhaka.`;
/** With the total once it is known where the order goes. */
const chargeFor = (insideDhaka: boolean) => (insideDhaka ? DELIVERY_CHARGES.insideDhaka : DELIVERY_CHARGES.outsideDhaka);
const totals = (subtotal: number, insideDhaka?: unknown) => {
  if (typeof insideDhaka !== "boolean") return `Products: ${subtotal} BDT, before delivery. ${DELIVERY}`;
  const charge = chargeFor(insideDhaka);
  return `Products ${subtotal} BDT + delivery ${charge} BDT (${insideDhaka ? "inside" : "outside"} Dhaka) = total ${subtotal + charge} BDT.`;
};

export const quoteItems = (items: unknown, products: Map<string, DraftProduct>, insideDhaka?: unknown): ToolOutcome => {
  if (Array.isArray(items) && !items.length) return { content: DELIVERY };
  const priced = priceItems(items, products);
  return priced.ok ? { content: totals(priced.subtotal, insideDhaka) } : { content: priced.problem, isError: true };
};

const productsFor = async (items: unknown): Promise<Map<string, DraftProduct>> => {
  const ids = (Array.isArray(items) ? items : []).map((i: any) => String(i?.product_id ?? ""));
  const found = await Product.find({ id: { $in: ids } }).select("id slug name price discountPrice isAvailable mainImageUrl").lean();
  return new Map(found.map((p: any) => [p.id, { ...p, _id: String(p._id), isAvailable: Boolean(p.isAvailable) }]));
};

/** Our own total, so the customer agrees to a price that the model did not work out. */
export const quoteOrder = async (conversationId: string, items: unknown, insideDhaka?: unknown) => {
  const products = await productsFor(items);
  const priced = priceItems(items, products);
  if (priced.ok) {
    const total = typeof insideDhaka === "boolean" ? { total: priced.subtotal + chargeFor(insideDhaka) } : {};
    void noteActivity(conversationId, { kind: "priced", items: activityItems(priced.lines), ...total });
  }
  return quoteItems(items, products, insideDhaka);
};

const AI_NAME = "Messenger AI";

/** The AI's own note is replaced; what staff wrote stays. */
export const mergeNotes = (notes: any[], message: string, time: Date) => [
  ...notes.filter((n) => n.name !== AI_NAME),
  { name: AI_NAME, message, time },
];

/** Called when an order used up a draft, so a later change does not become a second order. */
export const draftBecameOrder = async (sessionId: unknown, order?: unknown) => {
  if (typeof sessionId !== "string" || !sessionId.startsWith(DRAFT_PREFIX)) return;
  const _id = sessionId.slice(DRAFT_PREFIX.length);
  if (!isValidObjectId(_id)) return;
  await MessengerConversation.updateOne(
    { _id },
    { $set: { orderedAt: new Date() }, ...(order ? { $addToSet: { orders: order } } : {}) },
  );
};

const MAX_ORDERS = 3;

/** A placed order in words. Exported for tests. */
export const describeOrder = (order: any): string => {
  const items = (order.products ?? []).map((p: any) => `${p.quantity} x ${p.name}`).join(", ");
  const money = moneyForAi(order);
  return `Order number ${order.orderId}, status ${order.orderStatus}: ${items}. Total ${order.totalAmount} BDT, to ${order.deliveryAddress}.${money ? ` In detail: ${money}` : ""}`;
};

export interface OrderState {
  text: string;
  /** The only order numbers this customer may be told. */
  orderNumbers: string[];
}

/** What the AI may tell the customer about their orders, and only theirs. */
export const orderStateFor = async (conversationId: string): Promise<OrderState> => {
  const [draft, conversation]: [any, any] = await Promise.all([
    IncompleteOrders.findOne({ sessionId: draftSessionId(conversationId) })
      .populate("products.productDetails", "id name price discountPrice")
      .lean(),
    MessengerConversation.findById(conversationId).select("orderedAt orders").lean(),
  ]);
  const placed: any[] = conversation?.orders?.length
    ? await Order.find({ _id: { $in: conversation.orders } })
        .sort({ createdAt: -1 })
        .limit(MAX_ORDERS)
        .select(`${RECEIPT_FIELDS} orderStatus`)
        .lean()
    : [];
  const parts = placed.length ? [`Placed from this chat, newest first: ${placed.map(describeOrder).join(" ")}`] : [];
  if (draft) {
    const items = draft.products
      .filter((p: any) => p.productDetails)
      .map((p: any) => `${p.quantity} x ${p.productDetails.name} (id ${p.productDetails.id})`);
    parts.push(`Saved in this chat and waiting for our team to confirm: ${items.join(", ")}. Name ${draft.name}, mobile ${draft.phoneNumber}, address ${draft.deliveryAddress || "still missing"}. ${callForAi(draft.confirmationCall)}${draft.callAt ? ` They asked for a call, and it is planned for ${spokenTime(draft.callAt)}.` : ""} It has no order number yet: that comes when the team confirms, and until then the mobile number identifies it.`);
  } else if (!placed.length && conversation?.orderedAt) {
    // The number alone linked them, so the order may be another person's.
    parts.push("What was saved in this chat is no longer open, and no order can be seen here. Do not say that an order was placed. For anything about it, call request_human.");
  }
  return { text: parts.join(" ") || "Nothing is saved yet.", orderNumbers: placed.map((o) => o.orderId) };
};

interface Settled {
  /** What to tell the customer, in Bangla and in Latin letters. */
  text: string;
  latin: string;
  /** False when the address does not say, so the text is a question. */
  known: boolean;
}

/** The charge and the total in words. Exported for tests. */
export const chargeText = (address: string, subtotal: number, insideDhaka: boolean): Settled => {
  const charge = chargeFor(insideDhaka);
  const total = subtotal + charge;
  const bn = (n: number) => n.toLocaleString("bn-BD");
  return {
    known: true,
    text: `আপনার ঠিকানা (${address}) ঢাকা সিটির ${insideDhaka ? "ভেতরে" : "বাইরে"}, তাই ডেলিভারি চার্জ ${bn(charge)} টাকা। পণ্যের দাম ${bn(subtotal)} টাকা, সব মিলিয়ে মোট ${bn(total)} টাকা।`,
    latin: `Apnar thikana (${address}) Dhaka city-r ${insideDhaka ? "bhitore" : "baire"}, tai delivery charge ${charge} taka. Product er dam ${subtotal} taka, shob miliye mot ${total} taka.`,
  };
};

const ASK_PLACE: Settled = {
  known: false,
  text: "আপনার ঠিকানাটা কি ঢাকা সিটির ভেতরে, নাকি বাইরে? এলাকা আর জেলার নামটা লিখে দিন, তাহলে ডেলিভারি চার্জসহ মোট টাকাটা জানিয়ে দিচ্ছি।",
  latin: "Apnar thikana ta ki Dhaka city-r bhitore, naki baire? Elaka ar jela-r naam ta likhe din, tahole delivery charge shoho mot taka ta janiye dicchi.",
};

/**
 * Works out the total of a saved draft that has an address but no total.
 * `draft` needs its products filled in with their prices.
 */
export const settleTotal = async (draft: any): Promise<Settled> => {
  const insideDhaka = await isInsideDhaka(draft.deliveryAddress);
  if (insideDhaka === null) return ASK_PLACE;
  const subtotal = draft.products.reduce(
    (sum: number, p: any) => sum + (p.productDetails?.discountPrice || p.productDetails?.price || 0) * p.quantity,
    0,
  );
  const note = `Order draft from Messenger. ${totals(subtotal, insideDhaka)}`;
  await IncompleteOrders.updateOne(
    // Not if the customer changed the address meanwhile.
    { _id: draft._id, deliveryAddress: draft.deliveryAddress },
    { $set: { totalAmount: subtotal + chargeFor(insideDhaka) }, $push: { notes: { name: AI_NAME, message: note, time: new Date() } } },
    { timestamps: false },
  );
  return chargeText(draft.deliveryAddress, subtotal, insideDhaka);
};

const orderCard = (draft: Draft, products: Map<string, DraftProduct>, total: number, delivery: number): OrderCard => {
  const chosen = draft.products.flatMap(({ productDetails, quantity }) => {
    const product = [...products.values()].find((p) => p._id === productDetails);
    return product ? [{ product, quantity }] : [];
  });
  return {
    products: chosen.map(({ product: p }) => ({ _id: p._id, id: p.id ?? "", slug: p.slug ?? "", name: p.name, price: p.price, discountPrice: p.discountPrice, mainImageUrl: p.mainImageUrl ?? "", brand: "", productCategory: "", isAvailable: true, variants: [] })),
    lines: chosen.map(({ product, quantity }) => ({ name: product.name, quantity })),
    total,
    delivery,
  };
};

/** Saves or updates the conversation's one draft. An admin turns it into an order. */
export const saveDraft = async (
  conversationId: string,
  input: any,
): Promise<ToolOutcome & { created?: boolean; draft?: Draft; order?: OrderCard; receipt?: Words }> => {
  const products = await productsFor(input?.items);
  const checked = checkDraft(input, products);
  if (!checked.ok) return { content: checked.problem, isError: true };
  // The model often leaves this out, and without it there is no total.
  const address = checked.draft.deliveryAddress;
  const place = typeof input?.inside_dhaka === "boolean" ? input.inside_dhaka : address ? await isInsideDhaka(address) : null;

  const sessionId = draftSessionId(conversationId);
  const [existing, conversation] = await Promise.all([
    IncompleteOrders.findOne({ sessionId }).select("notes").lean(),
    MessengerConversation.findById(conversationId).select("orderedAt").lean(),
  ]);
  if (!existing && conversation?.orderedAt && Date.now() - Number(conversation.orderedAt) < RECENT_ORDER_MS) {
    return { content: "This customer's draft is already an order, so it cannot be changed here. Call request_human.", isError: true };
  }

  const { note, ...fields } = checked.draft;
  const sums = totals(checked.subtotal, place);
  const total = fields.deliveryAddress && typeof place === "boolean" ? { totalAmount: checked.subtotal + chargeFor(place) } : null;
  const adminNote = ["Order draft from Messenger.", sums, note].filter(Boolean).join(" ");
  await IncompleteOrders.updateOne(
    { sessionId },
    {
      ...(total ? {} : { $unset: { totalAmount: 1 } }),
      $set: { ...fields, ...total, notes: mergeNotes(existing?.notes ?? [], adminNote, new Date()) },
      // The Incomplete orders page and its count look for this status.
      $setOnInsert: { status: "Pending" },
    },
    { upsert: true },
  );
  const lines = [...products.values()].flatMap((product) => {
    const quantity = checked.draft.products.find((p) => p.productDetails === product._id)?.quantity;
    return quantity ? [{ product, quantity }] : [];
  });
  void noteActivity(conversationId, { kind: "draft", items: activityItems(lines), ...(total ? { total: total.totalAmount } : {}) });
  return {
    content: `Saved, not confirmed. ${sums} ${
      fields.deliveryAddress
        ? total
          ? "An order card is sent before your text, and a receipt right above it: products, prices, discount, delivery charge, total, name, mobile number and address. Repeat none of that. In one or two short sentences, ask them to look whether everything is right, the name, number and address too, and say they will get a call to confirm."
          : "The address does not show whether it is in Dhaka city: ask the customer for the area and district, then save again."
        : "The delivery address is still missing: ask for it, then save again."
    }`,
    created: !existing,
    draft: checked.draft,
    ...(total && typeof place === "boolean" ? { order: orderCard(checked.draft, products, total.totalAmount, chargeFor(place)), receipt: draftReceipt(receiptOfDraft(checked.draft, lines, total.totalAmount)) } : {}),
  };
};
