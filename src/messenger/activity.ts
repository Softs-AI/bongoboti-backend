import MessengerActivity from "../AdminModels/MessengerActivityModel";
import MessengerConversation from "../AdminModels/MessengerConversationModel";
import { ACTIVE_STATUSES } from "../calls/rules";

/** Writes down what a customer did. Never throws: the order and the call go on without it. */

const quietly = async (work: () => PromiseLike<unknown>): Promise<void> => {
  try {
    await work();
  } catch (error: any) {
    console.error(`messenger: activity not saved (${error?.name ?? "Error"})`);
  }
};

interface Product {
  id?: string;
  name: string;
  price: number;
  discountPrice: number;
  mainImageUrl?: string;
}

export const activityItems = (lines: { product: Product; quantity: number }[]) =>
  lines.map(({ product: p, quantity }) => ({ id: p.id ?? "", name: p.name, image: p.mainImageUrl ?? "", price: p.discountPrice || p.price, quantity }));

export const noteActivity = (
  conversationId: string,
  entry: { kind: "priced" | "draft"; items: ReturnType<typeof activityItems>; total?: number } | { kind: "dropped" } | { kind: "call_asked"; callAt: Date },
) => quietly(() => MessengerActivity.create({ conversationId, at: new Date(), ...entry }));

export const noteCall = (conversationId: string, ref: string, auto: boolean) =>
  quietly(() =>
    MessengerActivity.updateOne({ ref }, { $setOnInsert: { conversationId, kind: "call", at: new Date(), auto, status: "STARTING" } }, { upsert: true }),
  );

/** Only orders that came from a chat have a history there. */
export const noteOrderCall = (orderId: unknown, ref: string, auto: boolean) =>
  quietly(async () => {
    const conversation = await MessengerConversation.findOne({ orders: orderId }).select("_id").lean();
    if (conversation) await noteCall(String(conversation._id), ref, auto);
  });

/** Calls that are not about a Messenger customer are not on record, and stay so. */
export const noteCallStatus = (ref: string, status: string, reason = "") =>
  quietly(() =>
    MessengerActivity.updateOne(
      { ref, status: { $in: ACTIVE_STATUSES } },
      {
        $set: { status, reason, ...(ACTIVE_STATUSES.includes(status) ? {} : { endedAt: new Date() }) },
        ...(status === "ANSWERED" ? { $min: { answeredAt: new Date() } } : {}),
      },
    ),
  );
