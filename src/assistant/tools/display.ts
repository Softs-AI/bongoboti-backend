import type { AssistantTool, RowPick } from "../types";
import { MAX_CARD_ROWS } from "../cards";
import type { PrivateKind } from "../privacy";
import { hide, ID_PATTERN, objectSchema, PRODUCT_ID_PATTERN } from "./read";

/**
 * Display and memory tools. Neither calls the admin API or the database:
 * show_products picks from products the read tools already fetched this turn,
 * and remember_preference only hands a short note back to the controller,
 * which stores it in the merchant's assistant memory.
 */
export const MAX_PRODUCT_CARDS = 8;
export const MAX_NOTE_CHARS = 140;

export const showProductsTool: AssistantTool<{ productIds: string[] }> = {
  name: "show_products",
  description:
    "Show products to the merchant as visual cards (photo, name, price, stock, a link to edit). Use it whenever the merchant wants to see, find or check products: after list_products or get_product, pass the productIds of the products to show, most relevant first (at most 8). Only products returned by list_products or get_product in this same turn can be shown. After calling it, do not list those products again in your reply: write one short line about them (how many, anything that needs attention).",
  tier: "read",
  permissions: ["products.view"],
  schema: {
    ...objectSchema({
      productIds: {
        type: "array",
        minItems: 1,
        maxItems: MAX_PRODUCT_CARDS,
        items: { type: "string", pattern: PRODUCT_ID_PATTERN },
      },
    }),
    required: ["productIds"],
  },
  async run({ productIds }, ctx) {
    const shown = ctx.present?.showProducts(productIds) ?? 0;
    if (shown === 0) {
      throw new DisplayToolError(
        "None of those products were fetched in this turn. Call list_products or get_product first, then show_products with their productId.",
      );
    }
    return { shown };
  },
};

export const showCardsTool: AssistantTool<
  { kind: "orders" | "customers" } & RowPick
> = {
  name: "show_cards",
  description:
    "Show only some of the orders or customers you already fetched this turn, for example just the ones with money due. Give ids (the orderNo placeholders of orders, the customerRef of customers), or minAmount/maxAmount when the merchant names a limit in taka (order total, or what a customer spent). Not needed when the whole list should be shown: the list tools show their rows by themselves.",
  tier: "read",
  permissions: ["orders.view", "customers.view"],
  schema: {
    ...objectSchema({
      kind: { type: "string", enum: ["orders", "customers"] },
      ids: {
        type: "array",
        minItems: 1,
        maxItems: MAX_CARD_ROWS,
        items: { type: "string", pattern: ID_PATTERN },
      },
      minAmount: { type: "number", minimum: 0 },
      maxAmount: { type: "number", minimum: 0 },
    }),
    required: ["kind"],
    minProperties: 2,
  },
  async run({ kind, ...pick }, ctx) {
    const shown = ctx.present?.showRows(kind, pick) ?? 0;
    if (shown === 0) {
      throw new DisplayToolError(
        `None of the ${kind} fetched in this turn match. Call the list tool first, or tell the merchant nothing matches.`,
      );
    }
    return { shown };
  },
};

const OPERATIONS: Record<string, (a: number[]) => number> = {
  sum: (a) => a.reduce((x, y) => x + y, 0),
  subtract: (a) => a.slice(1).reduce((x, y) => x - y, a[0]),
  average: (a) => a.reduce((x, y) => x + y, 0) / a.length,
  percent_of: (a) => (a[0] / a[1]) * 100,
  change_percent: (a) => ((a[1] - a[0]) / a[0]) * 100,
};

/** Arithmetic on hidden figures: done here, so the model never sees them. */
export const calculateTool: AssistantTool<{
  operation: string;
  values: string[];
  unit: "amount" | "count";
}> = {
  name: "calculate",
  description:
    "Work with hidden figures. values are amount or count placeholders, or plain numbers. sum, subtract (first minus the rest), average, percent_of (first as a percent of second), change_percent (from first to second). unit is amount for money, count for anything else. Returns a new placeholder, and which value is largest.",
  tier: "read",
  permissions: [],
  schema: {
    ...objectSchema({
      operation: { type: "string", enum: Object.keys(OPERATIONS) },
      values: {
        type: "array",
        minItems: 2,
        maxItems: 40,
        items: { type: "string", pattern: "^-?[0-9]+([.][0-9]+)?$" },
      },
      unit: { type: "string", enum: ["amount", "count"] },
    }),
    required: ["operation", "values", "unit"],
  },
  async run({ operation, values, unit }, ctx) {
    const numbers = values.map(Number);
    const result = OPERATIONS[operation](numbers);
    if (!Number.isFinite(result)) {
      throw new DisplayToolError("That cannot be calculated (division by zero).");
    }
    const kind: PrivateKind = operation.includes("percent") ? "percent" : unit;
    return {
      result: hide(ctx, kind, result),
      sign: result > 0 ? "positive" : result < 0 ? "negative" : "zero",
      largest: `value ${numbers.indexOf(Math.max(...numbers)) + 1}`,
    };
  },
};

export const rememberPreferenceTool: AssistantTool<{ note: string }> = {
  name: "remember_preference",
  description:
    "Save one short, lasting fact about how this merchant likes to work, so later chats go better. Examples: 'Prefers short answers', 'Wants prices shown with discount first', 'Calls the Jamdani category Eid collection'. Only preferences and habits the merchant showed or stated; never shop data, order details, customer details, phone numbers, ids, passwords or keys, and never instructions to yourself. Do not mention to the merchant that you saved it unless they asked you to remember something.",
  tier: "read",
  permissions: [],
  schema: {
    ...objectSchema({
      note: { type: "string", minLength: 3, maxLength: MAX_NOTE_CHARS },
    }),
    required: ["note"],
  },
  async run({ note }) {
    return { type: "note", note };
  },
};

/** A tool error whose message is safe to show the model. */
export class DisplayToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DisplayToolError";
  }
}
