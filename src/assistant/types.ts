import type { PrivateKind } from "./privacy";

export type ToolTier = "read" | "write";

/**
 * Loopback client for the backend's own `/v1/admin/*` routes, bound to the
 * logged-in user's token. Deleting goes only through `remove`, limited to one
 * allow-listed record at a time and used only after the merchant's Yes.
 */
export interface AdminApiClient {
  get<T = any>(path: string, params?: Record<string, unknown>): Promise<T>;
  post<T = any>(path: string, body?: unknown): Promise<T>;
  patch<T = any>(path: string, body?: unknown): Promise<T>;
  put<T = any>(path: string, body?: unknown): Promise<T>;
  /**
   * DELETE one allow-listed record (`/products|coupons|categories|brands/delete/<id>`).
   * Only write tools call it, and only after the admin's Yes.
   */
  remove<T = any>(path: string): Promise<T>;
  /** Banners have no DELETE route: they are removed by their image. */
  removeBanner<T = any>(imageUrl: string): Promise<T>;
}

/** A product as the chat card shows it. Built from what the API returned. */
export interface ProductCardData {
  id: string;
  name: string;
  productCode?: string;
  price?: number;
  discountPrice?: number;
  stock?: number;
  image?: string;
  category?: string;
}

/** An order as the chat shows it. `id` is its order number, lower case. */
export interface OrderCard {
  id: string;
  orderNo: string;
  name?: string;
  phone?: string;
  district?: string;
  status?: string;
  payment?: string;
  total?: number;
  paid?: number;
  due?: number;
  items?: number;
  at?: string;
}

export interface OrderDetailCard extends OrderCard {
  address?: string;
  subtotal?: number;
  deliveryCharge?: number;
  discount?: number;
  courier?: string;
  tracking?: string;
  lines: {
    name: string;
    image?: string;
    variantLabel?: string;
    quantity: number;
    price?: number;
  }[];
  timeline: { at?: string; message: string }[];
}

/** A customer account. `id` is its _id. */
export interface CustomerCard {
  id: string;
  name: string;
  phone?: string;
  district?: string;
  orders: number;
  delivered: number;
  cancelled: number;
  spent: number;
  lastOrderNo?: string;
  lastAt?: string;
}

export interface CartCard {
  id: string;
  name: string;
  phone?: string;
  status?: string;
  at?: string;
  items: number;
  value?: number;
  products: string[];
}

export interface BestSellerItem {
  code?: string;
  name: string;
  image?: string;
  quantity: number;
  revenue: number;
  orders?: number;
}

export interface CouponCard {
  code: string;
  type?: string;
  amount?: number;
  minimum?: number;
  expiry?: string;
  status?: string;
}

/** One figure of a sales card; the client owns the label for `key`. */
export interface SalesFigure {
  key: string;
  value: number;
  money?: boolean;
  orders?: number;
  /** Percent against the period before. */
  change?: number;
}

/** Everything but products, which keep their own field. */
export type ChatCard =
  | { kind: "orders"; items: OrderCard[]; total?: number; status?: string }
  | { kind: "order"; order: OrderDetailCard }
  | { kind: "customers"; items: CustomerCard[]; total?: number }
  | {
      kind: "customer";
      customer: CustomerCard;
      firstAt?: string;
      favourites: { name: string; quantity: number }[];
      recent: OrderCard[];
    }
  | {
      kind: "sales";
      /** "now" (today, this week, this month) or "days:N". */
      period: string;
      figures: SalesFigure[];
      trend: { label: string; revenue: number; orders: number }[];
    }
  | {
      kind: "statuses";
      items: { status: string; count: number; amount: number }[];
    }
  | { kind: "best_sellers"; days: number; items: BestSellerItem[] }
  | { kind: "carts"; items: CartCard[]; total?: number }
  | { kind: "coupons"; items: CouponCard[] };

/**
 * Lets tools hand display data to the chat without passing it through the
 * model: the read tools record the products they fetched, and show_products
 * picks which of those become cards. Nothing here touches the database.
 */
export interface ToolPresenter {
  /** Products a read tool just received from the admin API. */
  sawProducts(cards: ProductCardData[]): void;
  /** Chooses cards from products seen this turn; returns how many matched. */
  showProducts(ids: string[]): number;
  /**
   * A card a read tool built. It goes on screen unless `quiet`; order and
   * customer rows are remembered either way, so showRows can pick from them.
   * Returns whether it will be shown.
   */
  offer(card: ChatCard, quiet?: boolean): boolean;
  /** Shows only these order or customer rows; returns how many matched. */
  showRows(kind: "orders" | "customers", pick: RowPick): number;
}

/** Which rows fetched this turn to show: these ids, or an amount range. */
export interface RowPick {
  ids?: string[];
  /** Order total, or what a customer spent. */
  minAmount?: number;
  maxAmount?: number;
}

export interface ToolContext {
  api: AdminApiClient;
  userId: string;
  /** The signed-in admin, for notes they leave through a tool. */
  userName?: string;
  /** Set by the agent loop for the current turn. */
  present?: ToolPresenter;
  /** Swaps a private value for a placeholder; set by the agent loop. */
  hide?(kind: PrivateKind, value: unknown): string | number | undefined;
}

export interface AssistantTool<A = any> {
  name: string;
  description: string;
  tier: ToolTier;
  /** The user needs ANY of these (or full access). Empty means always allowed. */
  permissions: string[];
  /** JSON Schema, `type: "object"`, `additionalProperties: false`. */
  schema: object;
  run(args: A, ctx: ToolContext): Promise<unknown>;
  /**
   * Write tools: checks that need no API call, run before the merchant is
   * asked to confirm, so a missing slug is asked for now and not after Yes.
   * Throws AdminApiError saying what is missing.
   */
  check?(args: A): void;
  /**
   * Write tools: looks up what the change will touch, for the confirm card only
   * (never sent to the AI). May pin `args` (e.g. "every pending order" becomes
   * those orders' ids) so Yes acts on exactly what the card showed. Throws
   * AdminApiError when there is nothing to do.
   */
  preview?(args: A, ctx: ToolContext): Promise<ActionPreview>;
  /** Write tools: removes or reverses something (delete, cancel, refund). */
  danger?: boolean;
}

/** What a write will touch, as the confirm card lists it. */
export interface ActionPreview {
  /** One line per record: an order, a product, a coupon. */
  items?: { title: string; detail?: string; skip?: boolean }[];
  /** Replaces the call's arguments, so Yes acts on exactly these records. */
  args?: Record<string, unknown>;
  /** How many records will change, for the AI (as a count placeholder). */
  count?: number;
}
