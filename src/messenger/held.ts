import MessengerConversation from "../AdminModels/MessengerConversationModel";
import { REPLY_WINDOW_MS } from "./events";
import { inTheirLetters, sendAndStoreText } from "./queue";
import { claimTry, isRestriction, loadRestriction } from "./restriction";

/** What customers must hear about their order although Meta stops the Page for now. */

const hold = (conversationId: string, text: string) =>
  MessengerConversation.updateOne({ _id: conversationId }, { $push: { held: { text, at: new Date() } } }, { timestamps: false });

/** Writes as the AI, in the letters they use. "held": it goes out once Meta allows it. False when Messenger refuses, as after 24 hours. */
export const sendOrHold = async (conversationId: string, words: { text: string; latin: string }): Promise<"sent" | "held" | false> => {
  const text = await inTheirLetters(conversationId, words);
  if (await loadRestriction()) {
    await hold(conversationId, text);
    return "held";
  }
  try {
    await sendAndStoreText(conversationId, text, { from: "ai" });
    return "sent";
  } catch (error) {
    if (!isRestriction(error)) return false;
    await hold(conversationId, text);
    return "held";
  }
};

/** Sends what was held, in one message for each customer. */
export const sendHeld = async (now = Date.now()): Promise<void> => {
  // Meta takes nothing from us any more for these.
  await MessengerConversation.updateMany(
    { "held.0": { $exists: true }, lastCustomerMessageAt: { $lte: new Date(now - REPLY_WINDOW_MS) } },
    { $unset: { held: 1 } },
    { timestamps: false },
  );
  // Whose 24 hours run out first.
  const waiting: any[] = await MessengerConversation.find({ "held.0": { $exists: true } }).sort({ lastCustomerMessageAt: 1 }).select("held").lean();
  for (const { _id } of waiting) {
    if (!(await claimTry())) return;
    // Taken first, so two servers cannot both send it.
    const taken: any = await MessengerConversation.findOneAndUpdate({ _id, "held.0": { $exists: true } }, { $unset: { held: 1 } }, { timestamps: false }).lean();
    if (!taken) continue;
    try {
      await sendAndStoreText(String(_id), taken.held.map((h: any) => h.text).join("\n\n"), { from: "ai" });
    } catch (error: any) {
      if (isRestriction(error)) {
        await MessengerConversation.updateOne({ _id }, { $push: { held: { $each: taken.held, $position: 0 } } }, { timestamps: false });
        return;
      }
      console.error(`messenger: held message not sent (${error?.name ?? "Error"} ${error?.code ?? ""})`);
    }
  }
};
