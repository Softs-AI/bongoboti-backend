import { RequestHandler } from "express";
import mongoose from "mongoose";
import { loadGeminiKey } from "../assistant/geminiKey";
import { CallEngineError, connectEngine, placeCall } from "../calls/engine";
import { callAboutPlacedOrder } from "../calls/orderCalls";
import { callAbout } from "../calls/queue";
import { recentCalls } from "../calls/recent";
import { callSettings, loadEngineKey, saveCallSettings } from "../calls/settings";
import Product from "../Models/ProductsModel";
import { AddNewHistory } from "../Utils/HistoryUtils";
import { normaliseBdPhone } from "../Utils/phoneNumber";

/** The numbers a setting may have. */
const RANGES = { waitSeconds: [30, 3600], retries: [0, 2], dailyLimit: [1, 1000] } as const;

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
    for (const [name, [min, max]] of Object.entries(RANGES)) {
      if (body?.[name] === undefined) continue;
      if (!Number.isInteger(body[name]) || body[name] < min || body[name] > max) {
        return fail(res, 400, `Enter a whole number from ${min} to ${max}.`);
      }
      Object.assign(patch, { [name]: body[name] });
    }
    const apiKey = typeof body?.apiKey === "string" ? body.apiKey.trim() : "";
    if (apiKey) {
      if (!/^[\x21-\x7e]{16,300}$/.test(apiKey)) return fail(res, 400, "The API key does not look right.");
      Object.assign(patch, { apiKey }, await connectEngine(apiKey));
    }
    for (const name of ["enabled", "websiteEnabled"] as const) {
      if (typeof body?.[name] !== "boolean") continue;
      if (body[name] && !apiKey && !now.connected) return fail(res, 400, "Connect the call engine first.");
      if (body[name] && !(await loadGeminiKey())) return fail(res, 400, "Add a Gemini key on the Integration page first.");
      patch[name] = body[name];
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
    const problem = await callAboutPlacedOrder(req.params.id, true);
    return problem ? fail(res, 400, problem) : res.json({ success: true });
  } catch (error) {
    return failed(res, "order call", error);
  }
};

export const getRecentCalls: RequestHandler = async (_req, res) => {
  try {
    return res.json({ success: true, ...(await recentCalls()) });
  } catch (error) {
    return failed(res, "recent calls", error);
  }
};

/** A real call to the number, about an order that does not exist. What is pressed changes nothing here. */
export const testCall: RequestHandler = async (req, res) => {
  try {
    const phone = normaliseBdPhone(req.body?.phone);
    if (!phone) return fail(res, 400, "Enter an 11-digit Bangladeshi mobile number.");
    const [settings, engineKey, geminiKey, product]: [Awaited<ReturnType<typeof callSettings>>, string, string, any] = await Promise.all([
      callSettings(),
      loadEngineKey(),
      loadGeminiKey(),
      Product.findOne({ isAvailable: true }).select("name discountPrice").lean(),
    ]);
    if (!settings.connected || !engineKey) return fail(res, 400, "Connect the call engine first.");
    if (!geminiKey) return fail(res, 400, "Add a Gemini key on the Integration page first.");
    if (!product) return fail(res, 400, "Add a product first: the test call reads one out.");
    await placeCall(engineKey, {
      phone,
      order_id: `test-${Date.now()}`,
      business_name: settings.shopName,
      customer_name: "",
      items: [product.name],
      amount_due: product.discountPrice,
      delivery_note: settings.deliveryNote,
      agent_gender: settings.voice,
      gemini_api_key: geminiKey,
    });
    return res.json({ success: true });
  } catch (error) {
    return failed(res, "test call", error);
  }
};
