import type { PrivacyVault } from "./privacy";
import type {
  BestSellerItem,
  CartCard,
  ChatCard,
  CouponCard,
  CustomerCard,
  OrderCard,
  OrderDetailCard,
  ProductCardData,
} from "./types";

/**
 * Builds the cards the chat shows (orders, customers, sales, ...) from what the
 * admin API returned. The full card goes to the merchant's screen and never to
 * the model; the model gets the rows the read tools return and the lines of
 * `describeCards`, both with placeholders for private values (privacy.ts).
 * Everything is bounded, because cards are stored with the chat.
 */

/** Rows one card shows; the page behind it has the rest. */
export const MAX_CARD_ROWS = 12;
/** Card groups one reply can carry. */
export const MAX_CARDS_PER_REPLY = 4;

type Rec = Record<string, any>;
const asRec = (value: unknown): Rec =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Rec)
    : {};
const asList = (value: unknown): Rec[] =>
  Array.isArray(value) ? value.map(asRec) : [];

const text = (value: unknown, max = 80): string | undefined => {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const clean = String(value).replace(/\s+/g, " ").trim();
  return clean ? clean.slice(0, max) : undefined;
};
const num = (value: unknown): number | undefined => {
  if (value === null || value === undefined || value === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : undefined;
};
const objectId = (value: unknown): string | undefined => {
  const s = String(value ?? "");
  return /^[a-f0-9]{24}$/i.test(s) ? s.toLowerCase() : undefined;
};
const when = (value: unknown): string | undefined => {
  if (!value) return undefined;
  const date = new Date(value as any);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
};

/**
 * Nothing is still owed on these. Delivered is one: the courier collected the
 * cash, and the shop's orders do not record that as paid.
 */
const SETTLED_STATUS =
  /^(delivered|cancelled|refunded|return|paid return|delivery failed|duplicate order)$/i;
export const amountDue = (order: unknown): number | undefined => {
  const o = asRec(order);
  if (SETTLED_STATUS.test(String(o.orderStatus ?? ""))) return undefined;
  // Not every order stores dueAmount; the total and what was paid always are.
  const total = num(o.totalAmount);
  return total === undefined ? undefined : Math.max(0, total - (num(o.paidAmount) ?? 0));
};

/** Drops undefined keys, so stored cards stay small. */
const tidy = <T extends object>(value: T): T =>
  Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== undefined),
  ) as T;

export const toOrderCard = (raw: unknown): OrderCard | null => {
  const o = asRec(raw);
  const orderNo = text(o.orderId, 40);
  if (!orderNo) return null;
  return tidy({
    id: orderNo.toLowerCase(),
    orderNo,
    name: text(o.name),
    phone: text(o.phoneNumber, 20),
    district: text(o.district, 40),
    status: text(o.orderStatus, 40),
    payment: text(o.paymentMethod, 40),
    total: num(o.totalAmount),
    paid: num(o.paidAmount),
    due: amountDue(o),
    items: asList(o.products).reduce(
      (sum, p) => sum + (num(p.quantity) ?? 0),
      0,
    ),
    at: when(o.createdAt),
  });
};

export const toOrderDetailCard = (raw: unknown): OrderDetailCard | null => {
  const o = asRec(raw);
  const base = toOrderCard(o);
  if (!base) return null;
  const discount =
    (num(o.discount) ?? 0) +
    (num(o.couponDiscount) ?? 0) +
    (num(o.adminDiscount) ?? 0);
  return tidy({
    ...base,
    address: text(o.deliveryAddress, 240),
    subtotal: num(o.productPrice),
    deliveryCharge: num(o.deliveryCharge),
    discount: discount > 0 ? discount : undefined,
    courier: text(o.bookedCourier, 40),
    tracking: text(o.courierTracking, 60),
    lines: asList(o.products)
      .slice(0, 10)
      .map((p) => {
        const discounted = num(p.discountPrice);
        return tidy({
          name: text(p.name, 120) ?? "Product",
          image: text(p.image, 500),
          variantLabel: text(p.variantLabel, 40),
          quantity: num(p.quantity) ?? 0,
          price: discounted && discounted > 0 ? discounted : num(p.price),
        });
      }),
    timeline: asList(o.trackingHistory)
      .slice(-5)
      .map((t) => tidy({ at: when(t.time), message: text(t.message, 120) ?? "" }))
      .filter((t) => t.message),
  });
};

export const toCustomerCard = (raw: unknown): CustomerCard | null => {
  const c = asRec(raw);
  const id = objectId(c._id);
  if (!id) return null;
  return tidy({
    id,
    name: text(c.name) ?? "Customer",
    phone: text(c.mobileNumber, 20),
    district: text(c.district, 40),
    orders: num(c.totalOrderCount) ?? 0,
    delivered: num(c.totalCompletedOrderCount) ?? 0,
    cancelled: num(c.totalCanceledOrderCount) ?? 0,
    spent: num(c.totalCompletedOrderAmount) ?? 0,
    lastOrderNo: text(c.latestOrderNo, 40),
    lastAt: when(c.lastOrderAt),
  });
};

export const toCartCard = (raw: unknown): CartCard | null => {
  const e = asRec(raw);
  const id = objectId(e._id);
  if (!id) return null;
  const lines = asList(e.products).map((p) => {
    const details = asRec(p.productDetails);
    return {
      name: text(details.name),
      quantity: num(p.quantity) ?? 1,
      price: num(details.discountPrice) || num(details.price) || 0,
    };
  });
  return tidy({
    id,
    name: text(e.name) ?? "Customer",
    phone: text(e.phoneNumber, 20),
    status: text(e.status, 40),
    at: when(e.createdAt),
    items: lines.reduce((sum, l) => sum + l.quantity, 0),
    value: num(lines.reduce((sum, l) => sum + l.quantity * l.price, 0)),
    products: lines.flatMap((l) => (l.name ? [l.name] : [])).slice(0, 3),
  });
};

export const toBestSeller = (raw: unknown): BestSellerItem | null => {
  const p = asRec(raw);
  const name = text(p.name, 120);
  if (!name) return null;
  return tidy({
    code: text(p.productId, 40),
    name,
    image: text(p.image, 500),
    quantity: num(p.totalQuantity) ?? 0,
    // What customers paid: totalRevenue is before the product discount.
    revenue: num(p.totalDiscountedRevenue) ?? 0,
  });
};

/** "active" or "expired" by the expiry date (the Coupons page's rule). */
export const couponState = (expiry: unknown): "active" | "expired" | undefined => {
  const at = expiry ? Date.parse(String(expiry)) : NaN;
  if (Number.isNaN(at)) return undefined;
  return at < Date.now() ? "expired" : "active";
};

export const toCouponCard = (raw: unknown): CouponCard | null => {
  const c = asRec(raw);
  const code = text(c.couponCode, 40);
  if (!code) return null;
  return tidy({
    code,
    type: text(c.discountType, 30),
    amount: num(c.discountAmount),
    minimum: num(c.minimumOrderAmount),
    expiry: when(c.expiryDate),
    // The stored `status` is a default ("pending") nothing updates; whether a
    // coupon works is its expiry date, as the Coupons page shows it.
    status: couponState(c.expiryDate),
  });
};

/** `rows` mapped with `build`, the nulls dropped and the list bounded. */
export const buildRows = <T>(
  rows: unknown[],
  build: (raw: unknown) => T | null,
  max = MAX_CARD_ROWS,
): T[] =>
  rows
    .flatMap((row) => {
      const card = build(row);
      return card ? [card] : [];
    })
    .slice(0, max);

// ---------------------------------------------------------------------------
// What the model is told about cards already on screen
// ---------------------------------------------------------------------------

const MAX_BRIEF_CHARS = 2400;
const plain = (value: unknown, max = 40) =>
  String(value ?? "")
    .replace(/[<>|\r\n]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

type Hide = PrivacyVault["hide"];

const orderLine = (o: Rec, hide: Hide) =>
  `order ${plain(hide("order", o.orderNo))}, ${plain(hide("customer", o.name))}, ${plain(o.status)}`;
const customerLine = (c: Rec, hide: Hide) =>
  `${plain(hide("customer", c.name))}, customerRef ${plain(c.id)}`;

const describeCard = (card: ChatCard, hide: Hide): string[] => {
  switch (card.kind) {
    case "orders":
      return card.items.map((o) => orderLine(o, hide));
    case "order":
      return [orderLine(card.order, hide)];
    case "customers":
      return card.items.map((c) => customerLine(c, hide));
    case "customer":
      return [customerLine(card.customer, hide)];
    case "best_sellers":
      return card.items.map(
        (p) =>
          `${plain(hide("product", p.name))}, productId ${plain(hide("code", p.code))}`,
      );
    case "carts":
      return card.items.map(
        (c) => `${plain(hide("customer", c.name))}, ${plain(c.status)}`,
      );
    case "coupons":
      return card.items.map((c) => `coupon ${plain(hide("coupon", c.code))}`);
    case "sales":
      return [`sales report (${plain(card.period)})`];
    case "statuses":
      return ["order status counts"];
    default:
      return [];
  }
};

/**
 * The cards of the latest two replies that had any, as numbered lines, so "the
 * second one" or "that customer" can be answered. Private values are hidden.
 * It goes into the system prompt as untrusted data, never into the replayed
 * replies: there the model would copy the format instead of calling a tool.
 */
export const describeCards = (
  messages: { products?: unknown; cards?: unknown }[],
  hide: Hide,
): string => {
  const withCards = messages
    .filter(
      (m) =>
        (Array.isArray(m?.cards) && m.cards.length > 0) ||
        (Array.isArray(m?.products) && m.products.length > 0),
    )
    .slice(-2)
    .reverse();
  const blocks = withCards.map((m, index) => {
    const groups: string[][] = [];
    if (Array.isArray(m.products) && m.products.length > 0) {
      groups.push(
        (m.products as ProductCardData[]).map(
          (p) =>
            `product ${plain(p.name, 60)}, productId ${plain(p.id)}`,
        ),
      );
    }
    for (const card of (Array.isArray(m.cards) ? m.cards : []) as ChatCard[]) {
      groups.push(describeCard(card, hide));
    }
    const lines = groups.map((group) =>
      group.map((line, i) => `${i + 1}. ${line}`).join("\n"),
    );
    return `${index === 0 ? "Latest cards" : "The cards before those"}:\n${lines.join("\n")}`;
  });
  return blocks.join("\n").slice(0, MAX_BRIEF_CHARS);
};
