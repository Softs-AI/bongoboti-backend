import { RequestHandler } from "express";
import mongoose from "mongoose";
import IncompleteOrders from "../AdminModels/IncompleteOrderModel";
import MessengerConversation from "../AdminModels/MessengerConversationModel";
import MessengerMessage from "../AdminModels/MessengerMessageModel";
import { loadGeminiKey } from "../assistant/geminiKey";
import { canReply } from "../messenger/events";
import { MetaApiError, registerWebhook, subscribePage, testConnection } from "../messenger/metaApi";
import { draftSessionId } from "../messenger/orderDraft";
import { pingInbox, sendAndStoreText } from "../messenger/queue";
import { connectionStatus, loadConnection, loadVerifyToken, MessengerConnection, saveConnection } from "../messenger/settings";
import { AddNewHistory } from "../Utils/HistoryUtils";
import { attachLabels } from "../Utils/productAttributes";

const PAGE_SIZE = 30;
const MESSAGES_PAGE = 50;
const MAX_REPLY = 1900;
/** The roles that can open Orders in the admin menu. */
const INBOX_ROLES = ["super-admin", "admin", "manager", "biller"];

const fail = (res: any, status: number, message: string) => res.status(status).json({ success: false, message });

const failed = (res: any, what: string, error: any) => {
  console.error(`messenger admin: ${what} failed (${error?.name ?? "Error"})`);
  if (error instanceof MetaApiError) return fail(res, 502, `Meta: ${error.message}`);
  return fail(res, 500, "Something went wrong. Please try again.");
};

/** `AdminVerify` loaded the user from the verified token. */
export const inboxRolesOnly: RequestHandler = (req, res, next) =>
  INBOX_ROLES.includes(req.body?.user?.role) ? next() : fail(res, 403, "Your role cannot open the Messenger inbox.");

export const validConversationId: RequestHandler = (req, res, next) =>
  mongoose.isValidObjectId(req.params.id) ? next() : fail(res, 404, "Conversation not found");

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const listConversations: RequestHandler = async (req, res) => {
  try {
    const page = Math.max(Number(req.query.page) || 1, 1);
    const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 100) : "";
    const draftIds: string[] = (await IncompleteOrders.distinct("sessionId", { sessionId: /^messenger-/ }))
      .map((id: string) => id.replace("messenger-", ""))
      .filter((id: string) => mongoose.isValidObjectId(id));
    const filter: any = {
      ...(req.query.filter === "human" ? { needsHuman: true } : {}),
      ...(req.query.filter === "draft" ? { _id: { $in: draftIds } } : {}),
    };
    if (search) {
      const match = { $regex: escapeRegex(search), $options: "i" };
      const inMessages = await MessengerMessage.distinct("conversationId", { text: match });
      filter.$or = [{ name: match }, { psid: match }, { _id: { $in: inMessages } }];
    }
    const [results, totalCount, needsHumanCount] = await Promise.all([
      MessengerConversation.find(filter).sort({ lastMessageAt: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).lean(),
      MessengerConversation.countDocuments(filter),
      MessengerConversation.countDocuments({ needsHuman: true }),
    ]);
    const drafts = new Set(draftIds);
    return res.json({
      success: true,
      results: results.map((c) => ({ ...c, hasDraft: drafts.has(String(c._id)) })),
      totalCount,
      totalPage: Math.ceil(totalCount / PAGE_SIZE) || 1,
      needsHumanCount,
    });
  } catch (error) {
    return failed(res, "list", error);
  }
};

export const getConversation: RequestHandler = async (req, res) => {
  try {
    const { id } = req.params;
    const before = new Date(String(req.query.before ?? ""));
    const older = isNaN(before.getTime()) ? {} : { sentAt: { $lt: before } };
    const [conversation, messages, draft, connection] = await Promise.all([
      MessengerConversation.findById(id).lean(),
      MessengerMessage.find({ conversationId: id, ...older }).sort({ sentAt: -1, _id: -1 }).limit(MESSAGES_PAGE + 1).lean(),
      IncompleteOrders.findOne({ sessionId: draftSessionId(id) })
        .populate({
          path: "products.productDetails",
          model: "Product",
          select:
            "name price discountPrice mainImageUrl productCategory slug _id deal rating brand isAvailable isPreOrder optionIds variants",
        })
        .lean(),
      connectionStatus(),
    ]);
    if (!conversation) return fail(res, 404, "Conversation not found");
    if (draft) await attachLabels((draft.products ?? []).map((line: any) => line.productDetails).filter(Boolean));
    return res.json({
      success: true,
      conversation,
      messages: messages.slice(0, MESSAGES_PAGE).reverse(),
      hasOlder: messages.length > MESSAGES_PAGE,
      canReply: canReply(conversation.lastCustomerMessageAt, new Date()),
      aiEnabled: connection.aiEnabled,
      draft: draft ?? null,
    });
  } catch (error) {
    return failed(res, "conversation", error);
  }
};

export const replyToConversation: RequestHandler = async (req, res) => {
  try {
    const { id } = req.params;
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!text) return fail(res, 400, "Write a message first.");
    if (text.length > MAX_REPLY) return fail(res, 400, `A message can have at most ${MAX_REPLY} characters.`);
    const conversation = await MessengerConversation.findById(id).lean();
    if (!conversation) return fail(res, 404, "Conversation not found");
    if (!canReply(conversation.lastCustomerMessageAt, new Date())) {
      return fail(res, 409, "24 hours have passed since the customer's last message. You can reply when they write again.");
    }
    // Before sending, so an AI answer in the making is dropped.
    await MessengerConversation.updateOne({ _id: id }, { $set: { aiOn: false } });
    await sendAndStoreText(id, text, { from: "admin", adminName: req.body.user?.name ?? "" });
    await MessengerConversation.updateOne(
      { _id: id },
      { $set: { needsHuman: false, humanReason: "", unreadCount: 0 }, $max: { answeredUpTo: new Date() } },
    );
    pingInbox();
    return res.json({ success: true });
  } catch (error) {
    pingInbox();
    return failed(res, "reply", error);
  }
};

export const updateConversation: RequestHandler = async (req, res) => {
  try {
    const { aiOn } = req.body ?? {};
    if (typeof aiOn !== "boolean") return fail(res, 400, "aiOn must be true or false");
    const conversation = await MessengerConversation.findByIdAndUpdate(req.params.id, {
      $set: { aiOn, ...(aiOn ? { needsHuman: false, humanReason: "" } : {}) },
      // AI starts with the next message, not with ones staff have already seen.
      ...(aiOn ? { $max: { answeredUpTo: new Date() } } : {}),
    }).lean();
    if (!conversation) return fail(res, 404, "Conversation not found");
    pingInbox();
    return res.json({ success: true });
  } catch (error) {
    return failed(res, "update", error);
  }
};

export const markConversationRead: RequestHandler = async (req, res) => {
  try {
    const { modifiedCount } = await MessengerConversation.updateOne(
      { _id: req.params.id, unreadCount: { $gt: 0 } },
      { $set: { unreadCount: 0 } },
    );
    if (modifiedCount) pingInbox();
    return res.json({ success: true });
  } catch (error) {
    return failed(res, "read", error);
  }
};

/* Settings: super admin only, see the routes. */

const sendSettings = async (res: any, notice?: string) =>
  res.json({ success: true, ...(await connectionStatus()), ...(notice ? { notice } : {}) });

const SUBSCRIBE_IN_META =
  "One step is left in Meta if it is not done yet: Messenger API settings, Add Subscriptions, tick messages, messaging_postbacks and message_echoes.";

/** Has Meta send this Page's messages here. Returns what is left to do by hand, if anything. */
const deliverMessagesHere = async (c: MessengerConnection, maySubscribe: boolean) => {
  await registerWebhook(c.appId, c.appSecret, await loadVerifyToken());
  if (!maySubscribe) return SUBSCRIBE_IN_META;
  await subscribePage(c);
  return undefined;
};

/** What went wrong or is left to do, or undefined. The connection stays saved either way. */
const subscribe = async (maySubscribe: boolean) => {
  const connection = await loadConnection();
  if (!connection) return "Saved. The Page is connected once the App ID, Page ID, token and app secret are all here.";
  try {
    const left = await deliverMessagesHere(connection, maySubscribe);
    return left && `Saved, and the webhook is set. ${left}`;
  } catch (error: any) {
    return `Saved, but Meta did not turn on message delivery yet: ${error?.message}. Check the app secret, then press Test connection.`;
  }
};

export const getMessengerSettings: RequestHandler = async (_req, res) => {
  try {
    return await sendSettings(res);
  } catch (error) {
    return failed(res, "settings", error);
  }
};

export const saveMessengerSettings: RequestHandler = async (req, res) => {
  try {
    const { body } = req;
    const given = (key: string) => (typeof body?.[key] === "string" ? body[key].trim() : "");
    const [pageToken, appSecret] = [given("pageToken"), given("appSecret")];
    const status = await connectionStatus();
    const appId = given("appId") || status.appId;
    const pageId = given("pageId") || status.pageId;
    const patch: Parameters<typeof saveConnection>[0] = {};
    let maySubscribe = false;

    const pageChanged = pageId !== status.pageId;
    const connecting = Boolean(pageToken || appSecret || pageChanged || appId !== status.appId);
    if (connecting) {
      if (!/^\d{5,30}$/.test(appId)) return fail(res, 400, "The App ID is a number. Find it at the top of the app in Meta.");
      if (!/^\d{5,30}$/.test(pageId)) return fail(res, 400, "The Page ID is a number. Find it in the Page's About section.");
      if (pageChanged && !pageToken) return fail(res, 400, "Enter the Page access token of this Page too.");
      if (appSecret && !/^[A-Za-z0-9]{16,128}$/.test(appSecret)) return fail(res, 400, "The app secret does not look right.");
      const saved = await loadConnection();
      const next = {
        appId,
        pageId,
        pageToken: pageToken || saved?.pageToken || "",
        appSecret: appSecret || saved?.appSecret || "",
      };
      if (!next.pageToken) return fail(res, 400, "Enter the Page access token too.");
      if (!next.appSecret) return fail(res, 400, "Enter the app secret too.");
      const checked = await testConnection(next);
      maySubscribe = checked.maySubscribe;
      Object.assign(patch, next, { pageName: checked.pageName });
    }
    if (typeof body?.shopFacts === "string") patch.shopFacts = body.shopFacts.trim().slice(0, 5000);
    let notice: string | undefined;
    if (typeof body?.aiEnabled === "boolean") {
      if (body.aiEnabled && !(await loadGeminiKey())) return fail(res, 400, "Add a Gemini key on the Dalal Chat page first.");
      if (body.aiEnabled && !connecting && !status.connected) {
        return fail(res, 400, "Connect the Page before turning AI on.");
      }
      patch.aiEnabled = body.aiEnabled;
    }
    await saveConnection(patch, req.body.user._id);
    if (connecting) notice = await subscribe(maySubscribe);
    await AddNewHistory({
      userId: String(req.body.user._id),
      title: "Messenger settings",
      descriptions: `Changed: ${Object.keys(patch).join(", ") || "nothing"}`,
    });
    pingInbox();
    return await sendSettings(res, notice);
  } catch (error) {
    return failed(res, "save settings", error);
  }
};

export const testMessengerSettings: RequestHandler = async (_req, res) => {
  try {
    const connection = await loadConnection();
    if (!connection) return fail(res, 400, "Save the App ID, Page ID, token and app secret first.");
    const { maySubscribe } = await testConnection(connection);
    const left = await deliverMessagesHere(connection, maySubscribe);
    return await sendSettings(
      res,
      left ? `The token and the webhook work. ${left}` : "The Page is connected and Meta delivers its messages here.",
    );
  } catch (error) {
    return failed(res, "test", error);
  }
};
