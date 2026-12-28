import type { Card } from "../Utils/catalogueTools";
import type { AgentReply } from "./agent";
import type { Attachment } from "./events";
import type { Photo } from "./knowledge";
import type { OrderCard } from "./metaApi";
import { isRestriction } from "./restriction";

/** Against somebody playing with the AI, and Meta taking the Page for a spammer. A long real chat stays below it. */
const MAX_REPLIES_PER_HOUR = 30;
export const HANDOVER_TEXT = "আপনার কথা আমাদের টিমকে জানিয়েছি। আমাদের একজন প্রতিনিধি সরাসরি আপনাকে কল করবেন। মোবাইল নম্বরটা আগে না দিয়ে থাকলে এখানে লিখে দিন।";
export const HANDOVER_TEXT_LATIN = "Apnar kotha amader team ke janiyechi. Amader ekjon protinidhi shorashori apnake call korben. Mobile number ta age na diye thakle ekhane likhe din.";

export interface ReplyJob {
  conversationId: string;
  /** The customer message that caused this job. */
  messageId: string;
}

export type Outcome = "sent" | "skipped" | "handover" | "held";

/** What was done with a message, for the record. */
export interface Decision {
  conversationId: string;
  messageId: string;
  outcome: Outcome;
  reason?: string;
  tools: { name: string; ok: boolean }[];
  corrected: string[];
  cards: number;
  durationMs: number;
}

export interface ReplyDeps {
  /** Waits for a reply that is just being sent to them. Returns how to let the next one go. */
  claim(conversationId: string, messageId: string): Promise<() => Promise<void>>;
  /** Must not throw. */
  note(decision: Decision): Promise<void>;
  /** For the Page and for this conversation. */
  isAiOn(conversationId: string): Promise<boolean>;
  /** While Meta lets the Page send nothing and it is not yet time to try again. */
  isHeld(): Promise<boolean>;
  /** Asked right before sending. Under a restriction only one reply gets to try. */
  mayTry(): Promise<boolean>;
  unanswered(conversationId: string): Promise<{ id: string; text: string; attachments: Attachment[]; heard?: string }[]>;
  /** Puts photos and voice messages into words. Returns the kind of a file that could not be read. */
  readFiles(messages: { id: string; attachments: Attachment[]; heard?: string }[]): Promise<string | undefined>;
  aiRepliesLastHour(conversationId: string): Promise<number>;
  think(conversationId: string): Promise<AgentReply>;
  typing(conversationId: string): Promise<void>;
  /** Both send and save. */
  sendText(conversationId: string, text: string): Promise<void>;
  sendCards(conversationId: string, cards: Card[]): Promise<void>;
  sendPhotos(conversationId: string, photos: Photo[]): Promise<void>;
  sendOrder(conversationId: string, order: OrderCard, bangla: boolean): Promise<void>;
  markAnswered(conversationId: string, messageId: string): Promise<void>;
  /** Tells the admins. False when they knew already. The AI stays on. */
  handover(conversationId: string, reason: string): Promise<boolean>;
}

/** Answers the customer once, or tells them that a person will. "held": still unanswered, for when Meta lets the Page write again. */
export const answerConversation = async (job: ReplyJob, deps: ReplyDeps): Promise<Outcome> => {
  const startedAt = Date.now();
  const seen: Seen = {};
  const outcome = await answer(job, deps, seen);
  // Nothing was decided about a message that somebody else dealt with.
  if (outcome !== "skipped" || seen.reply) {
    await deps.note({
      ...job,
      outcome,
      ...(outcome === "handover" && seen.reason ? { reason: seen.reason.slice(0, 300) } : {}),
      tools: seen.reply?.trace?.tools ?? [],
      corrected: seen.reply?.trace?.corrected ?? [],
      cards: seen.reply?.cards.length ?? 0,
      durationMs: Date.now() - startedAt,
    });
  }
  return outcome;
};

interface Seen {
  reply?: AgentReply;
  reason?: string;
}

const answer = async (job: ReplyJob, deps: ReplyDeps, seen: Seen): Promise<Outcome> => {
  const { conversationId, messageId } = job;

  /** What still waits, or null when this job is not the one to answer. */
  const waiting = async () => {
    if (!(await deps.isAiOn(conversationId))) return null;
    const messages = await deps.unanswered(conversationId);
    return messages[messages.length - 1]?.id === messageId ? messages : null;
  };

  let written = "";
  const handOver = async (reason: string, sayItOnce = false) => {
    seen.reason = reason;
    // The admin first: the customer's message may fail to go out.
    const isNews = await deps.handover(conversationId, reason);
    await deps.markAnswered(conversationId, messageId);
    if (sayItOnce && !isNews) return "handover" as const;
    const latin = /[a-z]/i.test(written) && !/[\u0980-\u09ff]/.test(written);
    await deps.sendText(conversationId, latin ? HANDOVER_TEXT_LATIN : HANDOVER_TEXT).catch(() => undefined);
    return "handover" as const;
  };

  const send = async (reply: AgentReply): Promise<Outcome> => {
    if (reply.handover) return handOver(reply.handover);
    if (!reply.text.trim() && !reply.cards.length && !reply.photos?.length) return handOver("The AI had no answer");

    if (!(await deps.mayTry())) return "held";
    try {
      // The text last: it asks for the order, and stays in sight above the keyboard.
      if (reply.cards.length) await deps.sendCards(conversationId, reply.cards);
      if (reply.photos?.length) await deps.sendPhotos(conversationId, reply.photos);
      if (reply.order) await deps.sendOrder(conversationId, reply.order, /[\u0980-\u09ff]/.test(reply.text));
      const receipt = reply.receipt?.[/[\u0980-\u09ff]/.test(reply.text) ? "text" : "latin"];
      // In one message, so the question stays under the receipt it is about.
      const text = [receipt, reply.text.trim()].filter(Boolean).join("\n\n");
      if (text) await deps.sendText(conversationId, text);
    } catch (error: any) {
      if (isRestriction(error)) return "held";
      return handOver(`Meta did not accept the AI's reply: ${String(error?.message ?? "").slice(0, 200)}`);
    }
    await deps.markAnswered(conversationId, messageId);
    return "sent";
  };

  const messages = await waiting();
  if (!messages) return "skipped";
  if (await deps.isHeld()) return "held";
  written = messages.map((m) => m.text).join(" ");
  const hasFile = messages.some((m) => m.attachments.some((a) => a.type !== "sticker"));
  if (messages.every((m) => !m.text.trim() && !m.attachments.length)) {
    await deps.markAnswered(conversationId, messageId);
    return "skipped";
  }
  if ((await deps.aiRepliesLastHour(conversationId)) >= MAX_REPLIES_PER_HOUR) {
    return handOver("Too many AI replies in one hour", true);
  }

  await deps.typing(conversationId);
  const unread = hasFile ? await deps.readFiles(messages) : undefined;
  if (unread) return (await waiting()) ? handOver(`The customer sent a file the AI could not read (${unread})`) : "skipped";
  // Once more: the AI is often only overloaded for a moment.
  const think = () => deps.think(conversationId).catch(() => deps.think(conversationId)).catch((error: any): AgentReply => {
    console.error(`messenger: AI failed (${error?.name ?? "Error"} ${error?.status ?? ""})`);
    return { text: "", cards: [], handover: "The AI did not answer" };
  });

  let reply = (seen.reply = await think());
  let release = await deps.claim(conversationId, messageId);
  try {
    // Thinking takes seconds: a new message or a staff reply makes this one stale.
    const now = await waiting();
    if (!now) return "skipped";
    if (now[0].id !== messages[0].id) {
      // Meanwhile the earlier of these messages were answered, so this reply would say it twice.
      await release();
      reply = seen.reply = await think();
      release = await deps.claim(conversationId, messageId);
      if (!(await waiting())) return "skipped";
    }
    return await send(reply);
  } finally {
    await release();
  }
};
