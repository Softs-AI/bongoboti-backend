import { createNewOrderUnified } from "../Controllers/OrderControllers";
import { orderFromDraft } from "./rules";

/** Orders the Messenger AI took and the customer confirmed. */
export const AI_ORDER_SOURCE = "messenger ai";

type Made = { orderId: string } | { problem: string };

/** Runs the checkout's own code, so stock, customer, totals and SMS are the same for every order. */
const checkout = (body: object) =>
  new Promise<{ status: number; data: any }>((resolve, reject) => {
    let code = 200;
    const res: any = {
      status: (value: number) => ((code = value), res),
      json: (data: any) => (resolve({ status: code, data }), res),
    };
    Promise.resolve(createNewOrderUnified({ body } as any, res, reject)).catch(reject);
  });

// One at a time: the checkout picks the next order number without a lock.
let last: Promise<unknown> = Promise.resolve();

/** Turns a confirmed draft into an order. The checkout removes the draft. Never throws. */
export const makeOrder = (draft: any): Promise<Made> => {
  const next = last.then(async (): Promise<Made> => {
    try {
      const order = orderFromDraft(draft);
      if ("problem" in order) return order;
      const now = new Date();
      const { status, data } = await checkout({
        name: draft.name,
        phoneNumber: draft.phoneNumber,
        deliveryAddress: draft.deliveryAddress,
        ...order,
        paymentMethod: "COD",
        orderStatus: "Confirmed",
        orderType: "manual",
        createdBy: "Messenger AI",
        createdFrom: AI_ORDER_SOURCE,
        customerSource: "messenger",
        signUpMethod: "none",
        signUpBy: "admin",
        userIpAddress: "not-found",
        sessionId: draft.sessionId,
        trackingHistory: [{ time: now, message: "Order Confirmed" }],
        notes: draft.notes ?? [],
        confirmationCall: draft.confirmationCall,
      });
      const orderId = data?.result?.orderId;
      return status === 200 && orderId ? { orderId } : { problem: "The order could not be saved." };
    } catch (error: any) {
      console.error(`calls: order not made (${error?.name ?? "Error"})`);
      return { problem: "The order could not be saved." };
    }
  });
  last = next;
  return next;
};
