import { Types } from "mongoose";
import { HttpStatusCode } from "axios";
import { RequestHandler } from "express";
import AssistantConversation, {
  ASSISTANT_MESSAGE_ROLES,
} from "../AdminModels/AssistantConversationModel";
import AssistantChatThread from "../AdminModels/AssistantChatThreadModel";
import AssistantTurnLog from "../AdminModels/AssistantTurnLogModel";
import AssistantPendingAction from "../AdminModels/AssistantPendingActionModel";
import type { PendingActionCard, PendingActionStatus } from "../assistant/actionPreview";
import AssistantUserMemory from "../AdminModels/AssistantUserMemoryModel";
import {
  buildMemoryBrief,
  cleanNote,
  detectLanguage,
  topicForTool,
} from "../assistant/memory";
import { createAdminApiClient } from "../assistant/adminApiClient";
import { ChatMessage, runAgentTurn } from "../assistant/agentLoop";
import { describeCards } from "../assistant/cards";
import { findCustomerWords } from "../assistant/customerNames";
import {
  createPrivacyVault,
  withoutCodes,
  type PrivacyVault,
  type PrivateCopy,
  type PrivateEntry,
} from "../assistant/privacy";
import { AUTO_MODEL, autoPlan } from "../assistant/autoModel";
import { getGeminiClient } from "../assistant/geminiClient";
import { loadGeminiModel, loadSoftAi } from "../assistant/geminiKey";
import { createSoftAiClient } from "../assistant/softAiClient";
import { loadShopOverview } from "../assistant/overview";
import { buildPersonalBrief, cleanPreferences } from "../assistant/personal";
import { permissionsForRole } from "../assistant/permissions";
import { assistantChatLimiter } from "../assistant/rateLimiter";
import { ALL_TOOLS, executeTool, toolsForUser } from "../assistant/toolRegistry";
import { IMAGE_KEY_PATTERN } from "../assistant/tools/writeCommon";
import { AddNewHistory } from "../Utils/HistoryUtils";

const MAX_MESSAGE_CHARS = 2000;
const MAX_IMAGE_KEYS = 10;
/** Stored conversation length; the oldest messages are dropped past this. */
const MAX_STORED_MESSAGES = 60;
/** How many stored messages are replayed to the model as history. */
const HISTORY_LIMIT = 20;
/** Each replayed message is cut to this many characters. */
const HISTORY_CONTENT_CAP = 4000;
/** A stored reply is cut to this many characters (bounds document size). */
const STORED_CONTENT_CAP = 8000;
const AUDIT_ARGS_CAP = 200;
const SHOP_NAME = "Bongoboti";

const imageKeyRegex = new RegExp(IMAGE_KEY_PATTERN);

// Shown when the agent loop throws. We cannot tell whether a tool already ran,
// so the wording does not promise that nothing happened.
const REPLY_FAILED =
  "Sorry, something went wrong. If you asked me to change something, please check the list before asking again.\n" +
  "দুঃখিত, কিছু সমস্যা হয়েছে। কিছু বদলাতে বলে থাকলে আবার বলার আগে তালিকাটি দেখে নিন।";

// Without the name check the message could carry a customer's name, so it is
// not sent at all.
/** How long a confirm card's Yes still works. */
const ACTION_TTL_MS = 30 * 60 * 1000;
const REPLY_ACTION_NOT_SAVED =
  "Sorry, I could not prepare that change. Please ask again.\n" +
  "দুঃখিত, কাজটি প্রস্তুত করা যায়নি। আবার বলুন।";
const REPLY_NOT_SENT =
  "Sorry, I could not check your message for customers' private details just now, so I did not send it to the AI. Please try again.\n" +
  "দুঃখিত, আপনার মেসেজে কাস্টমারের গোপন তথ্য আছে কি না এখন যাচাই করা যায়নি, তাই AI-এর কাছে পাঠানো হয়নি। আবার চেষ্টা করুন।";

const fail = (res: any, status: number, message: string) =>
  res.status(status).json({ success: false, message });

/** A log-safe label for an error: its class name and numeric status only. */
const errorLabel = (error: unknown): string => {
  const e = error as { name?: unknown; status?: unknown } | null;
  const name = typeof e?.name === "string" ? e.name.slice(0, 40) : "Error";
  return typeof e?.status === "number" ? `${name} ${e.status}` : name;
};

/**
 * The caller's identity, taken ONLY from the user document `AdminVerify`
 * loaded from the verified token. `TokenVerify` and `AdminVerify` overwrite
 * `tokenPayload`, `token` and `user` in the body, so a forged copy of those in
 * the JSON does not survive. The role decides which tools exist for the turn.
 */
const verifiedIdentity = (req: any) => {
  const user = req.body?.user;
  return {
    user,
    userId: user?._id ? String(user._id) : "",
    userName: typeof user?.name === "string" ? user.name.slice(0, 60) : "",
    token: req.body?.token,
    permissions: permissionsForRole(user?.role),
  };
};

const keyFilter = (id: { user: any }) => ({ userId: id.user._id });

/** Answers the request itself and returns null when the caller may not chat. */
export const allowed = (req: any, res: any) => {
  const id = verifiedIdentity(req);
  if (!id.userId) {
    fail(res, HttpStatusCode.Unauthorized, "Authentication required.");
    return null;
  }
  if (!id.permissions) {
    fail(res, HttpStatusCode.Forbidden, "Your role cannot use Dalal Chat.");
    return null;
  }
  return { ...id, permissions: id.permissions };
};

const loadStoredMessages = async (id: { user: any }, slice?: number): Promise<any[]> => {
  const projection = slice ? { messages: { $slice: -slice } } : { messages: 1 };
  const doc: any = await AssistantConversation.findOne(keyFilter(id)).select(projection).lean();
  return Array.isArray(doc?.messages) ? doc.messages : [];
};

/**
 * Files the turn in AssistantTurnLog, the one place every chat is kept.
 * Never blocks or fails the reply.
 */
const logTurn = async (
  id: { userId: string },
  parsed: { text: string; imageKeys: string[] },
  result: {
    reply: string;
    toolCalls: { name: string; ok: boolean }[];
    products?: unknown[];
    privateCopy?: { user: PrivateCopy; reply: PrivateCopy };
  },
  askedAt: Date,
): Promise<void> => {
  try {
    await AssistantTurnLog.create({
      userId: id.userId,
      message: (result.privateCopy?.user.text ?? "").slice(0, STORED_CONTENT_CAP),
      imageCount: parsed.imageKeys.length,
      reply: (result.privateCopy?.reply.text ?? "").slice(0, STORED_CONTENT_CAP),
      language: detectLanguage(parsed.text),
      tools: result.toolCalls.map((t) => ({ name: t.name, ok: t.ok })),
      productCount: Array.isArray(result.products) ? result.products.length : 0,
      durationMs: Date.now() - askedAt.getTime(),
    });
  } catch (error) {
    console.error(`assistant: turn log failed (${errorLabel(error)})`);
  }
};

/** Bounded copy of the cards for storage. */
const storedCards = (cards: unknown): any[] | undefined => {
  if (!Array.isArray(cards) || cards.length === 0) return undefined;
  return cards.slice(0, 8);
};

/**
 * Learns from one turn: the language the merchant wrote in, what the turn was
 * about, and any note the assistant chose to keep. Never blocks the reply.
 */
const MAX_MEMORY_NOTES = 10;
const rememberTurn = async (
  id: { user: any },
  text: string,
  toolCalls: { name: string; ok: boolean }[],
  rawNotes: string[] = [],
) => {
  try {
    const language = detectLanguage(text);
    const inc: Record<string, number> = { [`languages.${language}`]: 1 };
    for (const call of toolCalls) {
      const topic = call.ok ? topicForTool(call.name) : null;
      if (topic) inc[`topics.${topic}`] = (inc[`topics.${topic}`] ?? 0) + 1;
    }
    await AssistantUserMemory.updateOne(
      keyFilter(id),
      { $inc: inc, $set: { lastLanguage: language } },
      { upsert: true },
    );

    const notes = [...new Set(rawNotes.map(cleanNote).filter(Boolean))];
    if (notes.length) {
      const doc: any = await AssistantUserMemory.findOne(keyFilter(id)).select("notes").lean();
      const known = new Set(
        (Array.isArray(doc?.notes) ? doc.notes : []).map((n: any) => String(n?.text ?? "").toLowerCase()),
      );
      const fresh = notes.filter((n) => !known.has(n.toLowerCase()));
      if (fresh.length) {
        await AssistantUserMemory.updateOne(keyFilter(id), {
          $push: {
            notes: {
              $each: fresh.map((text) => ({ text, at: new Date() })),
              $slice: -MAX_MEMORY_NOTES,
            },
          },
        });
      }
    }
  } catch (error) {
    console.error(`assistant: updating memory failed (${errorLabel(error)})`);
  }
};

const loadBriefs = async (id: { user: any }) => {
  let doc: any = null;
  try {
    doc = await AssistantUserMemory.findOne(keyFilter(id)).lean();
  } catch {
    // The chat works without them.
  }
  const preferences = cleanPreferences(doc?.preferences);
  return {
    preferences,
    memory: preferences.memory ? buildMemoryBrief(doc) : "",
    personal: buildPersonalBrief(preferences),
  };
};

type Parsed =
  | { ok: true; text: string; imageKeys: string[] }
  | { ok: false; message: string };

const parseChatBody = (body: any): Parsed => {
  const message = body?.message;
  if (typeof message !== "string" || message.trim() === "") {
    return { ok: false, message: "Please type a message." };
  }
  if (message.length > MAX_MESSAGE_CHARS) {
    return {
      ok: false,
      message: `Message is too long (maximum ${MAX_MESSAGE_CHARS} characters).`,
    };
  }

  const rawKeys = body?.imageKeys;
  let imageKeys: string[] = [];
  if (rawKeys !== undefined && rawKeys !== null) {
    if (
      !Array.isArray(rawKeys) ||
      rawKeys.length > MAX_IMAGE_KEYS ||
      !rawKeys.every((k) => typeof k === "string" && imageKeyRegex.test(k))
    ) {
      return {
        ok: false,
        message: `imageKeys must be a list of up to ${MAX_IMAGE_KEYS} uploaded image keys.`,
      };
    }
    imageKeys = [...new Set(rawKeys as string[])];
  }

  return { ok: true, text: message.trim(), imageKeys };
};

/**
 * Earlier messages, only in the form that has the private values taken out. A
 * message from before that form existed is left out rather than sent as it is.
 */
const loadHistory = async (
  id: { user: any },
): Promise<{ history: ChatMessage[]; screenBrief: string; vault: PrivacyVault }> => {
  const stored = (await loadStoredMessages(id, HISTORY_LIMIT)).slice(-HISTORY_LIMIT);

  const history: ChatMessage[] = [];
  const seed: PrivateEntry[] = [];
  for (const m of stored) {
    if (!ASSISTANT_MESSAGE_ROLES.includes(m?.role)) continue;
    const text = m?.ai?.text;
    if (typeof text !== "string" || text === "") continue;
    if (Array.isArray(m.ai.vault)) seed.push(...m.ai.vault);
    history.push({ role: m.role, content: text.slice(0, HISTORY_CONTENT_CAP) });
  }
  const vault = createPrivacyVault(seed);
  return { history, screenBrief: describeCards(stored, vault.hide), vault };
};

/** The memory brief, and the customers' names a saved note may mention. */
const loadMemory = async (id: { user: any }) => {
  const briefs = await loadBriefs(id);
  return { ...briefs, names: await findCustomerWords(`${briefs.memory}\n${briefs.personal}`) };
};

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Only calls that change something: lookups would bury the history page. */
const auditToolCalls = async (
  ids: { userId: string },
  toolCalls: { name: string; args: string; ok: boolean }[],
) => {
  await Promise.all(toolCalls.map(async (call) => {
    try {
      const args = String(call.args ?? "")
        .replace(/\s+/g, " ")
        .slice(0, AUDIT_ARGS_CAP);
      await AddNewHistory({
        userId: ids.userId,
        title: `Dalal Chat: ${call.name}`,
        // The history page renders this as HTML.
        descriptions: `Confirmed in Dalal Chat, ${call.ok ? "done" : "failed"}.${args ? ` ${escapeHtml(args)}` : ""}`,
      });
    } catch (error) {
      console.error(`assistant: audit log failed (${errorLabel(error)})`);
    }
  }));
};

export const chatWithAssistant: RequestHandler = async (req, res) => {
  try {
    const id = allowed(req, res);
    if (!id) return;

    // Invalid input is rejected before it can use up the user's quota.
    const parsed = parseChatBody(req.body);
    if (!parsed.ok) return fail(res, HttpStatusCode.BadRequest, parsed.message);

    const soft = await loadSoftAi();
    const model = soft?.model ?? (await loadGeminiModel());
    const client = soft?.model
      ? createSoftAiClient(soft.apiKey, id.userId)
      : await getGeminiClient(
          id.userId,
          model === AUTO_MODEL ? { plan: autoPlan(parsed.text, parsed.imageKeys.length) } : {},
        );
    if (!client) {
      return fail(
        res,
        HttpStatusCode.ServiceUnavailable,
        "Dalal Chat has no API key yet. A super admin can add it on the Integration page.",
      );
    }

    if (!assistantChatLimiter.tryConsume(id.userId)) {
      return fail(
        res,
        HttpStatusCode.TooManyRequests,
        "You are sending messages too fast. Please wait a minute and try again.",
      );
    }

    const userMessage = parsed.imageKeys.length
      ? `${parsed.text}\n[attached image keys: ${parsed.imageKeys.join(", ")}]`
      : parsed.text;

    const api = createAdminApiClient({ token: id.token });
    const names = Promise.all([
      findCustomerWords(parsed.text),
      loadMemory(id),
    ]).catch((error) => {
      console.error(`assistant: customer name check failed (${errorLabel(error)})`);
      return null;
    });
    const [{ history, screenBrief, vault }, checked] = await Promise.all([
      loadHistory(id),
      names,
    ]);
    if (!checked) {
      return res.status(HttpStatusCode.Ok).json({
        success: true,
        reply: REPLY_NOT_SENT,
        toolCalls: [],
      });
    }
    const [messageNames, { memory: memoryBrief, personal: personalBrief, preferences, names: noteNames }] = checked;
    vault.knowNames(messageNames);
    vault.knowNames(noteNames);
    const tools = toolsForUser(id.permissions, ALL_TOOLS);

    const askedAt = new Date();
    let result: Awaited<ReturnType<typeof runAgentTurn>>;
    try {
      result = await runAgentTurn({
        history,
        userMessage,
        tools,
        ctx: { api, userId: id.userId, userName: id.userName },
        client,
        model,
        shopName: SHOP_NAME,
        ...(memoryBrief ? { memoryBrief } : {}),
        ...(personalBrief ? { personalBrief } : {}),
        ...(screenBrief ? { screenBrief } : {}),
        ...(preferences.language === "auto" ? { replyLanguage: detectLanguage(parsed.text) } : {}),
        vault,
        confirmWrites: true,
      });
    } catch (error) {
      // No message text, no error text: only what kind of failure it was.
      console.error(`assistant: chat turn failed (${errorLabel(error)})`);
      return res.status(HttpStatusCode.Ok).json({
        success: true,
        reply: REPLY_FAILED,
        toolCalls: [],
      });
    }

    // A prepared change is kept for the merchant's Yes; nothing ran yet.
    let action: PendingActionCard | undefined;
    if (result.action) {
      try {
        const pending = await AssistantPendingAction.create({
          userId: id.userId,
          tool: result.action.tool,
          args: result.action.args,
          expiresAt: new Date(Date.now() + ACTION_TTL_MS),
        });
        action = { ...result.action.card, id: String(pending._id), status: "pending" };
      } catch (error) {
        console.error(`assistant: saving pending action failed (${errorLabel(error)})`);
        result.reply = REPLY_ACTION_NOT_SAVED;
      }
    }

    if (preferences.memory) void rememberTurn(id, parsed.text, result.toolCalls, result.notes);
    void logTurn(id, parsed, result, askedAt);

    // Only the merchant's text and the final reply are kept. Tool messages and
    // tool output stay out of storage.
    try {
      const cards = storedCards(result.products);
      const pushed = {
        messages: {
          $each: [
            {
              role: "user",
              content: userMessage.slice(0, STORED_CONTENT_CAP),
              ...(result.privateCopy ? { ai: result.privateCopy.user } : {}),
              at: askedAt,
            },
            {
              role: "assistant",
              content: result.reply.slice(0, STORED_CONTENT_CAP),
              ...(cards ? { products: cards } : {}),
              ...(result.cards?.length ? { cards: result.cards } : {}),
              ...(action ? { action } : {}),
              ...(result.privateCopy ? { ai: result.privateCopy.reply } : {}),
              at: new Date(),
            },
          ],
          $slice: -MAX_STORED_MESSAGES,
        },
      };
      await AssistantConversation.updateOne(
        keyFilter(id),
        { $push: pushed, $set: { lastSeenAt: new Date() } },
        { upsert: true },
      );
    } catch (error) {
      console.error(`assistant: saving conversation failed (${errorLabel(error)})`);
    }

    return res.status(HttpStatusCode.Ok).json({
      success: true,
      reply: result.reply,
      ...(result.products?.length ? { products: result.products } : {}),
      ...(result.cards?.length ? { cards: result.cards } : {}),
      ...(action ? { action } : {}),
      toolCalls: result.toolCalls.map(({ name, ok }) => ({ name, ok })),
    });
  } catch (error) {
    console.error(`assistant: chat request failed (${errorLabel(error)})`);
    return fail(res, HttpStatusCode.InternalServerError, "Something went wrong.");
  }
};

/** A pending card older than its action's life shows as expired. */
const shownAction = (card: PendingActionCard): PendingActionCard =>
  card.status === "pending" && isActionExpired(card)
    ? { ...card, status: "expired", note: ACTION_NOTES.expired }
    : card;

// The card's id is the pending action's ObjectId, which carries its time.
const isActionExpired = (card: PendingActionCard) => {
  const created = /^[0-9a-f]{24}$/i.test(card.id)
    ? parseInt(card.id.slice(0, 8), 16) * 1000
    : 0;
  return !created || Date.now() - created > ACTION_TTL_MS;
};

const ACTION_NOTES = {
  declined: "ঠিক আছে, কিছু বদলানো হয়নি।",
  expired: "সময় পেরিয়ে গেছে, কিছু বদলানো হয়নি। দরকার হলে আবার বলুন।",
  done: "হয়ে গেছে।",
  failed: "করা যায়নি",
  busy: "এই কাজটি আগেই উত্তর দেওয়া হয়েছে।",
} as const;

/**
 * Puts the answer on the stored card and adds a short reply after it. The
 * reply's AI copy says only what happened (and the saved record's id, which
 * the next tool call may need), never a value.
 */
const recordActionAnswer = async (
  id: { user: any },
  actionId: string,
  answer: { status: PendingActionStatus; note: string; adminPath?: string; aiText: string },
) => {
  try {
    await AssistantConversation.updateOne(
      { ...keyFilter(id), "messages.action.id": actionId },
      {
        $set: {
          "messages.$.action.status": answer.status,
          "messages.$.action.note": answer.note,
          ...(answer.adminPath ? { "messages.$.action.adminPath": answer.adminPath } : {}),
        },
      },
    );
    await AssistantConversation.updateOne(keyFilter(id), {
      $push: {
        messages: {
          $each: [
            {
              role: "assistant",
              content: answer.note.slice(0, STORED_CONTENT_CAP),
              ai: { text: answer.aiText, vault: [] },
              at: new Date(),
            },
          ],
          $slice: -MAX_STORED_MESSAGES,
        },
      },
      $set: { lastSeenAt: new Date() },
    });
  } catch (error) {
    console.error(`assistant: saving action answer failed (${errorLabel(error)})`);
  }
};

/**
 * POST /assistant/actions/:actionId { decision: "yes" | "no" }
 *
 * The merchant's answer on a confirm card. Only the admin who asked can answer,
 * once, before it expires. Yes re-checks the role as it is now and runs the
 * tool with that admin's own token, so the admin routes apply their checks too.
 */
export const answerAssistantAction: RequestHandler = async (req, res) => {
  try {
    const id = allowed(req, res);
    if (!id) return;
    const actionId = String(req.params?.actionId ?? "");
    const decision = req.body?.decision;
    if (!/^[0-9a-f]{24}$/i.test(actionId) || (decision !== "yes" && decision !== "no")) {
      return fail(res, HttpStatusCode.BadRequest, "Invalid answer.");
    }
    if (!assistantChatLimiter.tryConsume(id.userId)) {
      return fail(
        res,
        HttpStatusCode.TooManyRequests,
        "You are sending messages too fast. Please wait a minute and try again.",
      );
    }

    const owner = { _id: actionId, userId: id.userId };
    // Claimed in one step, so a double tap can never run it twice.
    const claimed: any = await AssistantPendingAction.findOneAndUpdate(
      { ...owner, status: "pending", expiresAt: { $gt: new Date() } },
      { $set: { status: decision === "yes" ? "running" : "declined" } },
      { new: true },
    ).lean();

    if (!claimed) {
      const existing: any = await AssistantPendingAction.findOne(owner).select("status").lean();
      if (!existing) return fail(res, HttpStatusCode.NotFound, "This action was not found.");
      const expired = existing.status === "pending";
      const status: PendingActionStatus = expired ? "expired" : existing.status === "running" ? "pending" : existing.status;
      const note = expired ? ACTION_NOTES.expired : ACTION_NOTES.busy;
      if (expired) {
        await AssistantPendingAction.updateOne(owner, { $set: { status: "failed" } });
        await recordActionAnswer(id, actionId, {
          status: "expired",
          note,
          aiText: "The merchant tapped Yes too late; the change was not made.",
        });
      }
      return res.status(HttpStatusCode.Conflict).json({ success: false, status, message: note });
    }

    if (decision === "no") {
      const answer = {
        status: "declined" as const,
        note: ACTION_NOTES.declined,
        aiText: `The merchant tapped No on ${claimed.tool}; nothing was changed.`,
      };
      await recordActionAnswer(id, actionId, answer);
      return res.status(HttpStatusCode.Ok).json({ success: true, status: answer.status, reply: answer.note });
    }

    const tools = toolsForUser(id.permissions, ALL_TOOLS);
    const tool = tools.find((t) => t.name === claimed.tool && t.tier === "write");
    let result: Awaited<ReturnType<typeof executeTool>>;
    if (!tool) {
      result = { ok: false, error: "You do not have permission for this change." };
    } else {
      const args = claimed.args && typeof claimed.args === "object" ? claimed.args : {};
      result = await executeTool(tools, tool.name, JSON.stringify(args), {
        api: createAdminApiClient({ token: id.token }),
        userId: id.userId,
        userName: id.userName,
      });
    }

    const data: any = result.ok ? result.data : null;
    const adminPath =
      typeof data?.adminPath === "string" && data.adminPath.startsWith("/") ? data.adminPath : undefined;
    const savedId = typeof data?.id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(data.id) ? data.id : "";
    const error = result.ok ? "" : String(result.error).slice(0, 200);
    // A batch (many orders, products) says how many went through.
    const doneCount = Number.isInteger(data?.done) ? Number(data.done) : undefined;
    const failedCount = Number.isInteger(data?.failed) ? Number(data.failed) : 0;
    const batchNote =
      doneCount === undefined
        ? ACTION_NOTES.done
        : `${doneCount}টি হয়ে গেছে${failedCount ? `, ${failedCount}টি করা যায়নি, পেজে গিয়ে দেখে নিন` : ""}।`;
    const answer = result.ok
      ? {
          status: (doneCount === 0 ? "failed" : "done") as "done" | "failed",
          note: batchNote,
          ...(adminPath ? { adminPath } : {}),
          aiText: `The merchant tapped Yes and ${claimed.tool} ${doneCount === undefined ? "was carried out" : `changed ${doneCount} and could not change ${failedCount}`}${savedId ? ` (saved record id ${savedId})` : ""}.`,
        }
      : {
          status: "failed" as const,
          note: `${ACTION_NOTES.failed}: ${error}`,
          aiText: `The merchant tapped Yes but ${claimed.tool} failed: ${error}`,
        };
    await AssistantPendingAction.updateOne(owner, { $set: { status: answer.status } });
    await recordActionAnswer(id, actionId, answer);
    void auditToolCalls(id, [
      { name: claimed.tool, args: JSON.stringify(claimed.args ?? {}), ok: answer.status === "done" },
    ]);

    return res.status(HttpStatusCode.Ok).json({
      success: true,
      status: answer.status,
      reply: answer.note,
      ...(adminPath ? { adminPath } : {}),
    });
  } catch (error) {
    console.error(`assistant: action answer failed (${errorLabel(error)})`);
    return fail(res, HttpStatusCode.InternalServerError, "Something went wrong.");
  }
};

export const getAssistantSession: RequestHandler = async (req, res) => {
  try {
    const id = allowed(req, res);
    if (!id) return;

    const stored = await loadStoredMessages(id);
    const messages = stored
      .filter((m) => ASSISTANT_MESSAGE_ROLES.includes(m?.role))
      .map((m) => ({
        role: m.role,
        content: m.role === "assistant" ? withoutCodes(String(m.content ?? "")) : m.content,
        ...(Array.isArray(m.products) && m.products.length ? { products: m.products } : {}),
        ...(Array.isArray(m.cards) && m.cards.length ? { cards: m.cards } : {}),
        ...(m.action?.id ? { action: shownAction(m.action) } : {}),
        at: m.at,
      }));

    return res.status(HttpStatusCode.Ok).json({ success: true, messages });
  } catch (error) {
    console.error(`assistant: loading session failed (${errorLabel(error)})`);
    return fail(res, HttpStatusCode.InternalServerError, "Something went wrong.");
  }
};

/** The shop's figures for an empty chat, straight from the admin routes: no AI call. */
export const getAssistantOverview: RequestHandler = async (req, res) => {
  try {
    const id = allowed(req, res);
    if (!id) return;
    const result = await loadShopOverview(createAdminApiClient({ token: id.token }), id.permissions);
    return res.status(HttpStatusCode.Ok).json({ success: true, ...result });
  } catch (error) {
    console.error(`assistant: loading the overview failed (${errorLabel(error)})`);
    return fail(res, HttpStatusCode.InternalServerError, "Something went wrong.");
  }
};

const OBJECT_ID_HEX = /^[a-f0-9]{24}$/i;

/** Empties the live chat; it moves to the history, nothing is wiped. */
export const clearAssistantSession: RequestHandler = async (req, res) => {
  try {
    const id = allowed(req, res);
    if (!id) return;

    await archiveCurrent(id);
    return res.status(HttpStatusCode.Ok).json({ success: true });
  } catch (error) {
    console.error(`assistant: clearing session failed (${errorLabel(error)})`);
    return fail(res, HttpStatusCode.InternalServerError, "Something went wrong.");
  }
};

// ---------------------------------------------------------------------------
// Chat history (Dalal Chat page). The live chat is AssistantConversation; a
// finished one is moved to AssistantChatThread when a new chat starts or an
// older one is reopened. Everything is scoped to the verified user.

/** Older chats kept per user; the oldest go past this. */
const MAX_THREADS = 100;
const THREAD_TITLE_CHARS = 70;

const threadTitle = (messages: any[]): string => {
  const first = messages.find((m) => m?.role === "user" && typeof m.content === "string");
  const text = String(first?.content ?? "")
    .replace(/\n?\[attached image keys:[^\]]*\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "Photo chat";
  return text.length > THREAD_TITLE_CHARS
    ? `${text.slice(0, THREAD_TITLE_CHARS - 1).trimEnd()}…`
    : text;
};

const lastAt = (messages: any[]): Date => {
  const at = new Date(messages[messages.length - 1]?.at ?? Date.now());
  return Number.isNaN(at.getTime()) ? new Date() : at;
};

/** Moves the live chat (if it has messages) into the history. */
const archiveCurrent = async (id: { user: any }): Promise<void> => {
  // Take the messages and empty the live chat in one step, so two calls at
  // once (a double mount, two tabs) cannot file the same chat twice.
  const doc: any = await AssistantConversation.findOneAndUpdate(
    { ...keyFilter(id), "messages.0": { $exists: true } },
    { $set: { messages: [] }, $unset: { chatId: "" } },
    { new: false, projection: { messages: 1, chatId: 1 } },
  ).lean();
  const messages: any[] = Array.isArray(doc?.messages) ? doc.messages : [];
  if (messages.length === 0) return;
  // The chat keeps its id in the history, so a link to it stays valid.
  const chatId = OBJECT_ID_HEX.test(String(doc?.chatId ?? "")) ? String(doc.chatId) : undefined;

  try {
    await AssistantChatThread.create({
      ...(chatId ? { _id: chatId } : {}),
      ...keyFilter(id),
      title: threadTitle(messages),
      messages,
      lastMessageAt: lastAt(messages),
    });
  } catch (error) {
    // Put the chat back rather than lose it, unless a new one has started.
    await AssistantConversation.updateOne(
      { ...keyFilter(id), messages: { $size: 0 } },
      { $set: { messages, ...(chatId ? { chatId } : {}) } },
    );
    throw error;
  }

  // History is never trimmed: the list endpoint shows the latest MAX_THREADS.
};

const threadIdParam = (req: any): string | null => {
  const raw = String(req.params?.threadId ?? "");
  return OBJECT_ID_HEX.test(raw) ? raw : null;
};

export const listAssistantThreads: RequestHandler = async (req, res) => {
  try {
    const id = allowed(req, res);
    if (!id) return;
    const [rows, current]: [any[], any] = await Promise.all([
      AssistantChatThread.find(keyFilter(id))
        .sort({ lastMessageAt: -1 })
        .limit(MAX_THREADS)
        .select({ title: 1, lastMessageAt: 1, messageCount: { $size: "$messages" } })
        .lean(),
      AssistantConversation.findOne(keyFilter(id)).select("messages chatId").lean(),
    ]);
    const currentMessages: any[] = Array.isArray(current?.messages) ? current.messages : [];
    // A live chat with messages gets its lasting id the first time it is listed.
    let currentId = OBJECT_ID_HEX.test(String(current?.chatId ?? "")) ? String(current.chatId) : "";
    if (currentMessages.length && !currentId) {
      const fresh = new Types.ObjectId().toHexString();
      const set: any = await AssistantConversation.findOneAndUpdate(
        { ...keyFilter(id), chatId: { $exists: false } },
        { $set: { chatId: fresh } },
        { new: true, projection: { chatId: 1 } },
      ).lean();
      currentId = String(set?.chatId ?? "");
      if (!OBJECT_ID_HEX.test(currentId)) {
        const again: any = await AssistantConversation.findOne(keyFilter(id)).select("chatId").lean();
        currentId = OBJECT_ID_HEX.test(String(again?.chatId ?? "")) ? String(again.chatId) : "";
      }
    }
    return res.status(HttpStatusCode.Ok).json({
      success: true,
      current: currentMessages.length
        ? {
            ...(currentId ? { id: currentId } : {}),
            title: threadTitle(currentMessages),
            messageCount: currentMessages.length,
            lastMessageAt: lastAt(currentMessages),
          }
        : null,
      threads: rows.map((t) => ({
        id: String(t._id),
        title: t.title,
        messageCount: Number(t.messageCount ?? 0),
        lastMessageAt: t.lastMessageAt,
      })),
    });
  } catch (error) {
    console.error(`assistant: listing threads failed (${errorLabel(error)})`);
    return fail(res, HttpStatusCode.InternalServerError, "Something went wrong.");
  }
};

/** Starts a fresh chat; the current one goes to the history. */
export const startNewAssistantThread: RequestHandler = async (req, res) => {
  try {
    const id = allowed(req, res);
    if (!id) return;
    await archiveCurrent(id);
    return res.status(HttpStatusCode.Ok).json({ success: true });
  } catch (error) {
    console.error(`assistant: starting a new chat failed (${errorLabel(error)})`);
    return fail(res, HttpStatusCode.InternalServerError, "Something went wrong.");
  }
};

/** Reopens an older chat as the live one; the current one goes to the history. */
export const openAssistantThread: RequestHandler = async (req, res) => {
  try {
    const id = allowed(req, res);
    if (!id) return;
    const threadId = threadIdParam(req);
    if (!threadId) return fail(res, HttpStatusCode.BadRequest, "Invalid chat.");

    const thread: any = await AssistantChatThread.findOne({ ...keyFilter(id), _id: threadId })
      .select("messages")
      .lean();
    if (!thread) return fail(res, HttpStatusCode.NotFound, "That chat no longer exists.");

    await archiveCurrent(id);
    await AssistantConversation.updateOne(
      keyFilter(id),
      // The chat keeps its id while it is live again (see chatId).
      { $set: { messages: Array.isArray(thread.messages) ? thread.messages : [], chatId: String(thread._id) } },
      { upsert: true },
    );
    await AssistantChatThread.deleteOne({ ...keyFilter(id), _id: threadId });
    return res.status(HttpStatusCode.Ok).json({ success: true });
  } catch (error) {
    console.error(`assistant: opening a chat failed (${errorLabel(error)})`);
    return fail(res, HttpStatusCode.InternalServerError, "Something went wrong.");
  }
};
