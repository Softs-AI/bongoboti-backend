import { RequestHandler } from "express";
import mongoose from "mongoose";
import { loadGeminiKey } from "../assistant/geminiKey";
import { CallEngineError, connectEngine } from "../calls/engine";
import { callAboutPlacedOrder } from "../calls/orderCalls";
import { callAbout } from "../calls/queue";
import { callSettings, saveCallSettings } from "../calls/settings";
import { AddNewHistory } from "../Utils/HistoryUtils";

const fail = (res: any, status: number, message: string) => res.status(status).json({ success: false, message });

const failed = (res: any, what: string, error: any) => {
  if (error instanceof CallEngineError) return fail(res, 502, `Call engine: ${error.message}`);
  console.error(`admin calls: ${what} failed (${error?.name ?? "Error"})`);
  return fail(res, 500, "Something went wrong. Please try again.");
};

export const getCallSettings: RequestHandler = async (_req, res) => {
  try {
    return res.json({ success: true, ...(await callSettings()) });
  } catch (error) {
    return failed(res, "settings", error);
  }
};

export const updateCallSettings: RequestHandler = async (req, res) => {
  try {
    const { body } = req;
    const now = await callSettings();
    const patch: Parameters<typeof saveCallSettings>[0] = {};

    if (typeof body?.shopName === "string") {
      patch.shopName = body.shopName.trim().slice(0, 80);
      if (!patch.shopName) return fail(res, 400, "Enter the shop's name.");
    }
    if (typeof body?.deliveryNote === "string") patch.deliveryNote = body.deliveryNote.trim().slice(0, 200);
    if (body?.voice === "FEMALE" || body?.voice === "MALE") patch.voice = body.voice;
    if (body?.fromHour !== undefined || body?.toHour !== undefined) {
      const [from, to] = [body.fromHour ?? now.fromHour, body.toHour ?? now.toHour];
      if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to > 24 || from >= to) {
        return fail(res, 400, "The calling hours must start before they end.");
      }
      Object.assign(patch, { fromHour: from, toHour: to });
    }
    const apiKey = typeof body?.apiKey === "string" ? body.apiKey.trim() : "";
    if (apiKey) {
      if (!/^[\x21-\x7e]{16,300}$/.test(apiKey)) return fail(res, 400, "The API key does not look right.");
      Object.assign(patch, { apiKey }, await connectEngine(apiKey));
    }
    if (typeof body?.enabled === "boolean") {
      if (body.enabled && !apiKey && !now.connected) return fail(res, 400, "Connect the call engine first.");
      if (body.enabled && !(await loadGeminiKey())) return fail(res, 400, "Add a Gemini key on the Dalal Chat page first.");
      patch.enabled = body.enabled;
    }

    await saveCallSettings(patch, req.body.user._id);
    await AddNewHistory({
      userId: String(req.body.user._id),
      title: "Confirmation call settings",
      descriptions: `Changed: ${Object.keys(patch).join(", ") || "nothing"}`,
    });
    return res.json({ success: true, ...(await callSettings()) });
  } catch (error) {
    return failed(res, "save settings", error);
  }
};

/** Staff pressed the button, so it calls at any hour. */
export const callCustomer: RequestHandler = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, "Order not found");
    const problem = await callAbout({ _id: req.params.id }, true);
    return problem ? fail(res, 400, problem) : res.json({ success: true });
  } catch (error) {
    return failed(res, "call", error);
  }
};

/** The same for an order on the Orders page. */
export const callAboutOrder: RequestHandler = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, "Order not found");
    const problem = await callAboutPlacedOrder(req.params.id);
    return problem ? fail(res, 400, problem) : res.json({ success: true });
  } catch (error) {
    return failed(res, "order call", error);
  }
};
