import { HttpStatusCode } from "axios";
import { RequestHandler } from "express";
import AssistantUserMemory from "../AdminModels/AssistantUserMemoryModel";
import { cleanPreferences, hasSecret } from "../assistant/personal";
import { allowed } from "./AssistantController";

const fail = (res: any, status: number, message: string) => res.status(status).json({ success: false, message });

const failed = (res: any, what: string, error: any) => {
  console.error(`assistant personal: ${what} failed (${error?.name ?? "Error"})`);
  return fail(res, HttpStatusCode.InternalServerError, "Something went wrong. Please try again.");
};

/** Always the signed-in admin's own record: no id is taken from the request. */
const send = async (res: any, userId: unknown) => {
  const doc: any = await AssistantUserMemory.findOne({ userId }).select("preferences notes").lean();
  return res.status(HttpStatusCode.Ok).json({
    success: true,
    preferences: cleanPreferences(doc?.preferences),
    notes: (Array.isArray(doc?.notes) ? doc.notes : []).map((n: any) => ({ text: String(n.text), at: n.at })).reverse(),
  });
};

export const getAssistantPersonal: RequestHandler = async (req, res) => {
  const id = allowed(req, res);
  if (!id) return;
  try {
    return await send(res, id.user._id);
  } catch (error) {
    return failed(res, "reading", error);
  }
};

export const saveAssistantPersonal: RequestHandler = async (req, res) => {
  const id = allowed(req, res);
  if (!id) return;
  try {
    const preferences = cleanPreferences(req.body?.preferences);
    if (hasSecret(preferences)) {
      return fail(
        res,
        HttpStatusCode.BadRequest,
        "Leave out passwords, keys, phone numbers, emails and links: this text goes to Gemini with every message.",
      );
    }
    await AssistantUserMemory.updateOne({ userId: id.user._id }, { $set: { preferences } }, { upsert: true });
    return await send(res, id.user._id);
  } catch (error) {
    return failed(res, "saving", error);
  }
};

/** Forgets one note, or with no text everything Dalal Chat learned. Preferences stay. */
export const forgetAssistantMemory: RequestHandler = async (req, res) => {
  const id = allowed(req, res);
  if (!id) return;
  try {
    const text = req.body?.text;
    await AssistantUserMemory.updateOne(
      { userId: id.user._id },
      typeof text === "string"
        ? { $pull: { notes: { text } } }
        : { $set: { notes: [], topics: {}, languages: { bangla: 0, banglish: 0, english: 0 } }, $unset: { lastLanguage: 1 } },
    );
    return await send(res, id.user._id);
  } catch (error) {
    return failed(res, "forgetting", error);
  }
};
