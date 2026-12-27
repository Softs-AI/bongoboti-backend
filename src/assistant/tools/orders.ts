import { AdminApiError } from "../adminApiClient";
import { asRec, ID_PATTERN, OBJECT_ID_PATTERN } from "./read";
import { confirmation, objectSchema, writeTool } from "./writeCommon";

/**
 * A staff note on an order, and approving or hiding a review. Order status is
 * in bulk.ts. Booking a courier, changing items or an address, and sending SMS
 * stay on the order page.
 */
export const orderTools = [
  writeTool<{ orderId: string; note: string }>({
    name: "add_order_note",
    description:
      "Add a staff note to an order (customers do not see it). orderId is the order number, its placeholder exactly as given. The note is what the merchant asked to write down.",
    permissions: ["orders.update"],
    schema: {
      ...objectSchema({
        orderId: { type: "string", pattern: ID_PATTERN },
        note: { type: "string", minLength: 1, maxLength: 500, pattern: "\\S" },
      }),
      required: ["orderId", "note"],
    },
    async call(args, ctx) {
      // The note route answers an unknown order with a crash, so look first.
      const order = asRec(asRec(await ctx.api.get(`/orders/single-order/${args.orderId}`)).result);
      if (typeof order.orderId !== "string") throw new AdminApiError(404, "Order not found");
      await ctx.api.patch(`/orders/add/note/${order.orderId}`, {
        note: { name: ctx.userName || "Advance AI", message: args.note.trim() },
      });
      return confirmation({ name: order.orderId, adminPath: `/orders/${order.orderId}` });
    },
  }),
];

export const reviewTools = [
  writeTool<{ reviewId: string; approve: boolean }>({
    name: "review_approval",
    description:
      "Approve a product review so the shop shows it (approve true), or hide it (approve false). reviewId comes from list_reviews.",
    permissions: ["reviews.manage"],
    schema: {
      ...objectSchema({
        reviewId: { type: "string", pattern: OBJECT_ID_PATTERN },
        approve: { type: "boolean" },
      }),
      required: ["reviewId", "approve"],
    },
    async call(args, ctx) {
      await ctx.api.put(`/review/approve/${args.reviewId}`, { isApproved: args.approve });
      return { ok: true, approved: args.approve, adminPath: "/products/reviews" };
    },
  }),
];
