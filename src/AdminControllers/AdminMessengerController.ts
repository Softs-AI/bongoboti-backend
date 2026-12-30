import { aiResults } from "../messenger/results";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { randomUUID } from "crypto";
import { RequestHandler } from "express";
import mongoose from "mongoose";
import IncompleteOrders from "../AdminModels/IncompleteOrderModel";
import MessengerConversation from "../AdminModels/MessengerConversationModel";
import MessengerMessage from "../AdminModels/MessengerMessageModel";
import { loadGeminiKey } from "../assistant/geminiKey";
import { S3_BUCKET } from "../Config";
import Users from "../Models/UserModels";
import { emailStaff } from "../messenger/alerts";
import { closeCase } from "../messenger/cases";
import { canStaffReply } from "../messenger/events";
import { mimeTypeOf } from "../messenger/files";
import { MetaApiError, registerWebhook, subscribePage, testConnection } from "../messenger/metaApi";
import { draftSessionId } from "../messenger/orderDraft";
import { chatsWith, customerOrders, orderStates } from "../messenger/orderState";
import { createOrderTemplates, sendLateUpdate } from "../messenger/orderUpdates";
import { readPeriod } from "../messenger/performance";
import { answerWaiting, notify, pingInbox, sendAndStoreFile, sendAndStoreText } from "../messenger/queue";
import { messengerReport } from "../messenger/report";
import { customerTimeline } from "../messenger/customerTimeline";
import { loadRestriction } from "../messenger/restriction";
import { connectionStatus, loadConnection, loadVerifyToken, MessengerConnection, saveConnection } from "../messenger/settings";
import { pauseEnd, waitingConversations, withQuotes } from "../messenger/store";
import { s3Config } from "../Utils/AWSOptions";
import { isEmail } from "../Utils/sendMail";
import { AddNewHistory } from "../Utils/HistoryUtils";
import { attachLabels } from "../Utils/productAttributes";

const PAGE_SIZE = 30;
const MESSAGES_PAGE = 50;
const MAX_REPLY = 1900;
const MAX_ALERT_EMAILS = 5;
const SENDABLE = {
  "image/jpeg": { type: "image", extension: "jpg" },
  "image/png": { type: "image", extension: "png" },
  "audio/wav": { type: "audio", extension: "wav" },
} as const;
/** The roles that can open Orders in the admin menu. */
const INBOX_ROLES = ["super-admin", "admin", "manager", "biller"];
/** The report compares staff by name. */
const REPORT_ROLES = ["super-admin", "admin"];

const fail = (res: any, status: number, message: string) => res.status(status).json({ success: false, message });

const failed = (res: any, what: string, error: any) => {
  console.error(`messenger admin: ${what} failed (${error?.name ?? "Error"})`);
  if (error instanceof MetaApiError) return fail(res, 502, `Meta: ${error.message}`);
  return fail(res, 500, "Something went wrong. Please try again.");
};

/** `AdminVerify` loaded the user from the verified token. */
export const inboxRolesOnly: RequestHandler = (req, res, next) =>
  INBOX_ROLES.includes(req.body?.user?.role) ? next() : fail(res, 403, "Your role cannot open the Messenger inbox.");

export const reportRolesOnly: RequestHandler = (req, res, next) =>
  REPORT_ROLES.includes(req.body?.user?.role) ? next() : fail(res, 403, "Your role cannot open the Messenger report.");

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
    const wanted = (["pending", "progress", "likely"] as const).find((state) => req.query.only === `order_${state}`);
    const byOrder = wanted ? await chatsWith(wanted, draftIds) : null;
    const filter: any = {
      ...(byOrder ? { $and: [{ _id: { $in: byOrder } }] } : {}),
      ...(req.query.filter === "human" ? { needsHuman: true } : {}),
      ...(req.query.filter === "draft" ? { _id: { $in: draftIds } } : {}),
      ...(req.query.only === "unread" ? { unreadCount: { $gt: 0 } } : {}),
      ...(req.query.only === "urgent" ? { urgent: true } : {}),
      ...(req.query.only === "mine" ? { "assignedTo.id": req.body.user._id } : {}),
      ...(req.query.only === "unassigned" ? { needsHuman: true, assignedTo: null } : {}),
    };
    if (search) {
      const match = { $regex: escapeRegex(search), $options: "i" };
      const inMessages = await MessengerMessage.distinct("conversationId", { text: match });
      filter.$or = [{ name: match }, { psid: match }, { _id: { $in: inMessages } }];
    }
    const [results, totalCount, needsHumanCount, restriction] = await Promise.all([
      MessengerConversation.find(filter).select("-notes -memory.summary -memory.facts -memory.open").sort({ urgent: -1, lastMessageAt: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).lean(),
      MessengerConversation.countDocuments(filter),
      MessengerConversation.countDocuments({ needsHuman: true }),
      loadRestriction(),
    ]);
    const drafts = new Set(draftIds);
    const rows = results.map((c) => ({ ...c, hasDraft: drafts.has(String(c._id)) }));
    const states = await orderStates(rows);
    return res.json({
      success: true,
      results: rows.map(({ memory, ...row }) => ({ ...row, order: states.get(String(row._id)) })),
      totalCount,
      totalPage: Math.ceil(totalCount / PAGE_SIZE) || 1,
      needsHumanCount,
      restriction: restriction && { ...restriction, waiting: (await waitingConversations()).length },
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
    const [conversation, messages, draft, connection, restriction] = await Promise.all([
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
      loadRestriction(),
    ]);
    if (!conversation) return fail(res, 404, "Conversation not found");
    if (draft) await attachLabels((draft.products ?? []).map((line: any) => line.productDetails).filter(Boolean));
    return res.json({
      success: true,
      conversation,
      messages: await withQuotes(id, messages.slice(0, MESSAGES_PAGE).reverse()),
      hasOlder: messages.length > MESSAGES_PAGE,
      canReply: canStaffReply(conversation.lastCustomerMessageAt, new Date()),
      aiEnabled: connection.aiEnabled,
      restricted: Boolean(restriction),
      draft: draft ?? null,
    });
  } catch (error) {
    return failed(res, "conversation", error);
  }
};

/** What the customer chose, ordered and was called about, newest page first. */
export const getTimeline: RequestHandler = async (req, res) => {
  try {
    const before = typeof req.query.before === "string" && req.query.before ? req.query.before : undefined;
    const timeline = await customerTimeline(req.params.id, before);
    return timeline ? res.json({ success: true, ...timeline }) : fail(res, 404, "Conversation not found");
  } catch (error) {
    return failed(res, "timeline", error);
  }
};

/** How many orders this customer made and where each one is. */
export const getCustomerOrders: RequestHandler = async (req, res) => {
  try {
    const found = await customerOrders(req.params.id);
    return found ? res.json({ success: true, ...found }) : fail(res, 404, "Conversation not found");
  } catch (error) {
    return failed(res, "orders", error);
  }
};

const sendAsStaff = async (res: any, id: string, staffName: string, send: () => Promise<void>) => {
  const conversation = await MessengerConversation.findById(id).lean();
  if (!conversation) return fail(res, 404, "Conversation not found");
  if (!canStaffReply(conversation.lastCustomerMessageAt, new Date())) {
    return fail(res, 409, "7 days have passed since the customer's last message. You can reply when they write again.");
  }
  // Before sending, so an AI answer in the making is dropped.
  await MessengerConversation.updateOne({ _id: id }, { $set: { aiPausedUntil: pauseEnd() } });
  await send();
  await MessengerConversation.updateOne(
    { _id: id },
    { $set: { needsHuman: false, humanReason: "", unreadCount: 0 }, $max: { answeredUpTo: new Date() } },
  );
  await closeCase(id, staffName);
  pingInbox();
  return res.json({ success: true });
};

/** The file is the whole body. `keepUser` saved who sends it. */
export const sendFileToConversation: RequestHandler = async (req, res) => {
  try {
    const { id } = req.params;
    const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const mimeType = mimeTypeOf(data);
    if (!(mimeType in SENDABLE)) return fail(res, 400, "Only photos and voice messages can be sent.");
    const { type, extension } = SENDABLE[mimeType as keyof typeof SENDABLE];
    const name = `messenger-${randomUUID()}.${extension}`;
    return await sendAsStaff(res, id, res.locals.user?.name ?? "", async () => {
      const Key = `others/${name}`;
      await s3Config.send(new PutObjectCommand({ Bucket: S3_BUCKET, Key, Body: data, ContentType: mimeType }));
      await sendAndStoreFile(id, { type, mimeType, name, data }, Key, res.locals.user?.name ?? "");
    });
  } catch (error) {
    pingInbox();
    return failed(res, "send file", error);
  }
};

/** The raw body parser replaces `req.body`, where the checks put the user. */
export const keepUser: RequestHandler = (req, res, next) => {
  res.locals.user = req.body?.user;
  next();
};

export const replyToConversation: RequestHandler = async (req, res) => {
  try {
    const { id } = req.params;
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!text) return fail(res, 400, "Write a message first.");
    if (text.length > MAX_REPLY) return fail(res, 400, `A message can have at most ${MAX_REPLY} characters.`);
    return await sendAsStaff(res, id, req.body.user?.name ?? "", () => sendAndStoreText(id, text, { from: "admin", adminName: req.body.user?.name ?? "" }));
  } catch (error) {
    pingInbox();
    return failed(res, "reply", error);
  }
};

/** Unlike a reply, it neither settles what the customer waits for nor pauses the AI. */
export const sendOrderUpdate: RequestHandler = async (req, res) => {
  try {
    const conversation = await MessengerConversation.findById(req.params.id).select("lastCustomerMessageAt").lean();
    if (!conversation) return fail(res, 404, "Conversation not found");
    if (!canStaffReply(conversation.lastCustomerMessageAt, new Date())) {
      return fail(res, 409, "7 days have passed since the customer's last message. You can reply when they write again.");
    }
    const sent = await sendLateUpdate(req.params.id, req.body.user?.name ?? "");
    return sent ? res.json({ success: true }) : fail(res, 409, "This update was sent already.");
  } catch (error) {
    pingInbox();
    return failed(res, "order update", error);
  }
};

/** Staff a conversation can be given to. Names only. */
const inboxStaff = () =>
  Users.find({ role: { $in: INBOX_ROLES }, isSuspended: { $ne: true } }).select("name role").sort({ name: 1 }).lean();

export const getInboxTeam: RequestHandler = async (_req, res) => {
  try {
    return res.json({ success: true, results: (await inboxStaff()).map((u: any) => ({ id: String(u._id), name: u.name, role: u.role })) });
  } catch (error) {
    return failed(res, "team", error);
  }
};

const MAX_NOTE = 1000;
const MAX_NOTES = 100;

export const addNote: RequestHandler = async (req, res) => {
  try {
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!text) return fail(res, 400, "Write a note first.");
    if (text.length > MAX_NOTE) return fail(res, 400, `A note can have at most ${MAX_NOTE} characters.`);
    const { modifiedCount } = await MessengerConversation.updateOne(
      { _id: req.params.id },
      { $push: { notes: { $each: [{ text, by: req.body.user.name ?? "", byId: req.body.user._id, at: new Date() }], $slice: -MAX_NOTES } } },
      { timestamps: false },
    );
    if (!modifiedCount) return fail(res, 404, "Conversation not found");
    pingInbox();
    return res.json({ success: true });
  } catch (error) {
    return failed(res, "add note", error);
  }
};

/** Everybody may take back their own notes, a super admin all. */
export const deleteNote: RequestHandler = async (req, res) => {
  try {
    const { user } = req.body;
    if (!mongoose.isValidObjectId(req.params.noteId)) return fail(res, 404, "Note not found");
    const mine = user.role === "super-admin" ? {} : { byId: user._id };
    const { modifiedCount } = await MessengerConversation.updateOne(
      { _id: req.params.id },
      { $pull: { notes: { _id: req.params.noteId, ...mine } } },
      { timestamps: false },
    );
    if (!modifiedCount) return fail(res, 403, "Only the person who wrote a note can delete it.");
    pingInbox();
    return res.json({ success: true });
  } catch (error) {
    return failed(res, "delete note", error);
  }
};

export const updateConversation: RequestHandler = async (req, res) => {
  try {
    const { aiOn, needsHuman, urgent, noFollowUps, assignedTo } = req.body ?? {};
    const assigns = assignedTo === null || typeof assignedTo === "string";
    if (typeof aiOn !== "boolean" && needsHuman !== false && typeof urgent !== "boolean" && typeof noFollowUps !== "boolean" && !assigns) return fail(res, 400, "Nothing to change");
    const person: any = assignedTo ? (await inboxStaff()).find((u: any) => String(u._id) === assignedTo) : null;
    if (assignedTo && !person) return fail(res, 400, "This person cannot open the Messenger inbox.");
    const conversation = await MessengerConversation.findByIdAndUpdate(req.params.id, {
      $set: {
        ...(typeof aiOn === "boolean" ? { aiOn } : {}),
        ...(needsHuman === false ? { needsHuman: false, humanReason: "" } : {}),
        ...(typeof urgent === "boolean" ? { urgent } : {}),
        ...(typeof noFollowUps === "boolean" ? { noFollowUps } : {}),
        ...(person ? { assignedTo: { id: person._id, name: person.name } } : {}),
      },
      $unset: { ...(aiOn ? { aiPausedUntil: "" } : {}), ...(assigns && !person ? { assignedTo: "" } : {}) },
    }).lean();
    if (!conversation) return fail(res, 404, "Conversation not found");
    if (needsHuman === false) await closeCase(req.params.id, req.body.user?.name ?? "");
    // The person hears of it, unless they took it themselves.
    if (person && String(person._id) !== String(req.body.user?._id) && String(conversation.assignedTo?.id) !== assignedTo) {
      await notify(req.params.id, "messenger_assigned", `Messenger customer given to ${person.name}`, `${conversation.name || "A customer"}, by ${req.body.user?.name ?? "staff"}.${conversation.humanReason ? ` ${conversation.humanReason}` : ""}`, false);
    }
    if (aiOn) await answerWaiting(req.params.id).catch(() => undefined);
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
  "One step is left in Meta if it is not done yet: Messenger API settings, Add Subscriptions, tick messages, messaging_postbacks, message_echoes, message_reactions and message_reads.";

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
    if (Array.isArray(body?.alertEmails)) {
      const emails = [...new Set(body.alertEmails.map((e: unknown) => String(e).trim().toLowerCase()).filter(Boolean))] as string[];
      const wrong = emails.find((e) => !isEmail(e));
      if (wrong) return fail(res, 400, `"${wrong.slice(0, 100)}" is not an email address.`);
      if (emails.length > MAX_ALERT_EMAILS) return fail(res, 400, `At most ${MAX_ALERT_EMAILS} email addresses.`);
      patch.alertEmails = emails;
    }
    if (typeof body?.orderUpdates === "boolean" && body.orderUpdates !== status.orderUpdates) {
      if (body.orderUpdates && !connecting && !status.connected) return fail(res, 400, "Connect the Page first.");
      patch.orderUpdatesSince = body.orderUpdates ? new Date() : null;
    }
    let notice: string | undefined;
    if (typeof body?.aiEnabled === "boolean") {
      if (body.aiEnabled && !(await loadGeminiKey())) return fail(res, 400, "Add a Gemini key on the Integration page first.");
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

/** Has Meta approve the messages that go out later than 24 hours. */
export const allowLateUpdates: RequestHandler = async (req, res) => {
  try {
    const { missing, problem } = await createOrderTemplates(req.body.user._id);
    if (missing) return fail(res, 502, `Meta did not approve all messages: ${problem} The Page token needs the permission page_utility_messaging.`);
    return await sendSettings(res);
  } catch (error) {
    return failed(res, "late updates", error);
  }
};

export const testAlertEmail: RequestHandler = async (_req, res) => {
  try {
    const { alertsGoTo } = await connectionStatus();
    if (!alertsGoTo.length) return fail(res, 400, "Save an email address first.");
    const problem = await emailStaff(
      alertsGoTo,
      "Test email from Messenger",
      "Emails like this one come when a customer needs a person, or when an order comes in.",
      "/messenger",
    );
    return problem ? fail(res, 502, `The email was not sent: ${problem}`) : res.json({ success: true });
  } catch (error) {
    return failed(res, "test email", error);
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

export const getAiResults: RequestHandler = async (_req, res) => {
  try {
    return res.json({ success: true, ...(await aiResults(7)) });
  } catch (error) {
    return failed(res, "results", error);
  }
};

export const getMessengerReport: RequestHandler = async (req, res) => {
  try {
    const period = readPeriod(req.query.from, req.query.to);
    if (!period) return fail(res, 400, "Choose a period of at most a year.");
    return res.json({ success: true, ...(await messengerReport(period.from, period.to)) });
  } catch (error) {
    return failed(res, "report", error);
  }
};
