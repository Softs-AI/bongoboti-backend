import { isValidObjectId } from "mongoose";
import IncompleteOrders from "../AdminModels/IncompleteOrderModel";
import MessengerConversation from "../AdminModels/MessengerConversationModel";
import Product from "../Models/ProductsModel";
import { DELIVERY_CHARGES } from "../Utils/deliveryCharges";
import { normaliseBdPhone } from "../Utils/phoneNumber";
import type { ToolOutcome } from "../Utils/catalogueTools";

const MAX_QUANTITY = 20;
const RECENT_ORDER_MS = 3 * 24 * 60 * 60 * 1000;
export const DRAFT_PREFIX = "messenger-";

export interface DraftProduct {
  _id: string;
  name: string;
  price: number;
  discountPrice: number;
  isAvailable: boolean;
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
  if (!deliveryAddress) return no("The delivery address is missing.");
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
const totals = (subtotal: number) => `Products: ${subtotal} BDT, before delivery. ${DELIVERY}`;

export const quoteItems = (items: unknown, products: Map<string, DraftProduct>): ToolOutcome => {
  if (Array.isArray(items) && !items.length) return { content: DELIVERY };
  const priced = priceItems(items, products);
  return priced.ok ? { content: totals(priced.subtotal) } : { content: priced.problem, isError: true };
};

const productsFor = async (items: unknown): Promise<Map<string, DraftProduct>> => {
  const ids = (Array.isArray(items) ? items : []).map((i: any) => String(i?.product_id ?? ""));
  const found = await Product.find({ id: { $in: ids } }).select("id name price discountPrice isAvailable").lean();
  return new Map(found.map((p: any) => [p.id, { ...p, _id: String(p._id), isAvailable: Boolean(p.isAvailable) }]));
};

/** Our own total, so the customer agrees to a price that the model did not work out. */
export const quoteOrder = async (items: unknown) => quoteItems(items, await productsFor(items));

const AI_NAME = "Messenger AI";

/** The AI's own note is replaced; what staff wrote stays. */
export const mergeNotes = (notes: any[], message: string, time: Date) => [
  ...notes.filter((n) => n.name !== AI_NAME),
  { name: AI_NAME, message, time },
];

/** Called when an order used up a draft, so a later change does not become a second order. */
export const draftBecameOrder = async (sessionId: unknown) => {
  if (typeof sessionId !== "string" || !sessionId.startsWith(DRAFT_PREFIX)) return;
  const _id = sessionId.slice(DRAFT_PREFIX.length);
  if (isValidObjectId(_id)) await MessengerConversation.updateOne({ _id }, { $set: { orderedAt: new Date() } });
};

/** Saves or updates the conversation's one draft. An admin turns it into an order. */
export const saveDraft = async (
  conversationId: string,
  input: any,
): Promise<ToolOutcome & { created?: boolean; draft?: Draft }> => {
  const checked = checkDraft(input, await productsFor(input?.items));
  if (!checked.ok) return { content: checked.problem, isError: true };

  const sessionId = draftSessionId(conversationId);
  const [existing, conversation] = await Promise.all([
    IncompleteOrders.findOne({ sessionId }).select("notes").lean(),
    MessengerConversation.findById(conversationId).select("orderedAt").lean(),
  ]);
  if (!existing && conversation?.orderedAt && Date.now() - Number(conversation.orderedAt) < RECENT_ORDER_MS) {
    return { content: "This customer's draft is already an order, so it cannot be changed here. Call request_human.", isError: true };
  }

  const { note, ...fields } = checked.draft;
  await IncompleteOrders.updateOne(
    { sessionId },
    {
      $set: { ...fields, notes: mergeNotes(existing?.notes ?? [], note || "Order draft from Messenger", new Date()) },
      // The Incomplete orders page and its count look for this status.
      $setOnInsert: { status: "Pending" },
    },
    { upsert: true },
  );
  return {
    content: `Draft saved, not confirmed. ${totals(checked.subtotal)} Tell the customer that our team will confirm the order.`,
    created: !existing,
    draft: checked.draft,
  };
};
