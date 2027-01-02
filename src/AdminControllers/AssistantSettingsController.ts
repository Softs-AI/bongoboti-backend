import { HttpStatusCode } from "axios";
import { RequestHandler } from "express";
import { AUTO_CHECK_MODEL, AUTO_MODEL } from "../assistant/autoModel";
import {
  checkGeminiKey,
  findBackupModel,
  GeminiError,
  listGeminiModels,
  MODEL_PATTERN,
  tryGeminiModel,
} from "../assistant/geminiClient";
import {
  geminiKeyStatus,
  leaveSoftAi,
  loadGeminiKey,
  loadGeminiModel,
  loadSoftAi,
  removeGeminiKey,
  saveGeminiKey,
  saveGeminiModel,
  saveMonthlyBudget,
  saveSoftAi,
  softAiStatus,
} from "../assistant/geminiKey";
import { priceStatus } from "../assistant/geminiPrices";
import { loadKeyQuota } from "../assistant/keyQuota";
import { listSoftModels } from "../assistant/softAiClient";
import { assistantChatLimiter } from "../assistant/rateLimiter";
import { wakeAllModels } from "../assistant/modelRace";
import { AddNewHistory } from "../Utils/HistoryUtils";

const KEY_PATTERN = /^[A-Za-z0-9._-]{20,200}$/;

const fail = (res: any, status: number, message: string) =>
  res.status(status).json({ success: false, message });

/** Error text could quote the request, so only its kind is logged. */
const failed = (res: any, what: string, error: any) => {
  console.error(`assistant settings: ${what} failed (${error?.name ?? "Error"})`);
  return fail(res, HttpStatusCode.InternalServerError, "Something went wrong. Please try again.");
};

/** `AdminVerify` loaded the user from the verified token. */
export const isSuperAdmin = (req: any, res: any) => {
  if (req.body?.user?.role === "super-admin") return true;
  fail(res, HttpStatusCode.Forbidden, "Only a super admin can change Dalal Chat settings.");
  return false;
};

/** Automatic has no model of its own, so its first choice is tried. */
const modelToTry = (choice: string) => (choice === AUTO_MODEL ? AUTO_CHECK_MODEL : choice);

const sendStatus = async (res: any, notice?: string) => {
  const soft = await softAiStatus();
  return res.status(HttpStatusCode.Ok).json({
    success: true,
    ...(await geminiKeyStatus()),
    // Empty while Soft AI answers, so that no Gemini model shows as in use.
    model: soft.softModel ? "" : await loadGeminiModel(),
    ...soft,
    ...(notice ? { notice } : {}),
  });
};

const addHistory = (req: any, descriptions: string) =>
  AddNewHistory({ userId: String(req.body.user._id), title: "Dalal Chat settings", descriptions }).catch(
    () => console.error("assistant settings: audit log failed"),
  );

type KeyCheck = { problem: string } | { notice?: string };

/** Error text could quote the request, so only the kind of failure is logged. */
const failureOf = (step: string, error: unknown) => {
  const e = error instanceof GeminiError ? error : new GeminiError();
  console.error(
    `assistant settings: ${step} failed status=${e.status ?? "none"} reason=${e.reason ?? "none"} code=${e.code ?? "none"}`,
  );
  return e;
};

const label = (e: GeminiError) => [e.status, e.reason].filter(Boolean).join(" ") || e.code || "no answer";

/** Whether the model answers now. Busy or out of quota passes, so that is only a notice. */
const checkModel = async (apiKey: string, model: string, saved: string): Promise<KeyCheck & { missing?: boolean }> => {
  try {
    await tryGeminiModel(apiKey, model);
    return {};
  } catch (error) {
    const e = failureOf("model check", error);
    if (e.status === 404) return { problem: `This key cannot use the model ${model}. Nothing was saved.`, missing: true };
    if (e.status === 402) return { notice: `${saved}, but the key's Google billing account has no credit left. Add credit to use Dalal Chat.` };
    if (e.status !== undefined && e.status < 500 && e.status !== 429) {
      return { problem: `Gemini refused to answer with ${model} (${label(e)}). Nothing was saved. Try another model, or check billing in Google AI Studio.` };
    }
    const backup = await findBackupModel(apiKey, model);
    const limited = e.status === 429;
    if (backup) {
      return {
        notice: limited
          ? `${saved}, but this key's usage limit for ${model} is reached. Dalal Chat will answer with ${backup} meanwhile.`
          : `${saved}. ${model} is slow or busy right now, so Dalal Chat will answer with ${backup} until it is quick again.`,
      };
    }
    if (limited) return { notice: `${saved}, but this key's usage limit is reached for now. Check its quota or billing if this continues.` };
    return { notice: `${saved}, but Gemini is not answering right now (${label(e)}). Try a message in a few minutes.` };
  }
};

/** Whether Google accepts the key at all. */
const checkKey = async (apiKey: string): Promise<KeyCheck> => {
  try {
    await checkGeminiKey(apiKey);
  } catch (error) {
    const e = failureOf("key check", error);
    if (e.status === 400 || e.status === 401 || e.status === 403) {
      return { problem: "Gemini did not accept this key. Copy it again from Google AI Studio." };
    }
    if (e.status !== 429) {
      return { problem: `Could not check the key with Gemini (${label(e)}), so it was not saved. Please try again.` };
    }
  }
  return {};
};

/** The models a Soft AI key can use, or why there are none. */
const softModels = async (apiKey: string): Promise<{ models: string[]; problem?: string }> => {
  try {
    return { models: await listSoftModels(apiKey) };
  } catch (error) {
    const e = failureOf("Soft AI model list", error);
    return {
      models: [],
      problem:
        e.status === 401 || e.status === 403
          ? "Soft AI did not accept this key. Check it and try again."
          : "Soft AI could not be reached. Please try again in a minute.",
    };
  }
};

/** The key just typed, else the saved one. */
const softKeyOf = async (body: any): Promise<{ apiKey: string; isNew: boolean } | null> => {
  const typed = typeof body?.apiKey === "string" ? body.apiKey.trim() : "";
  if (typed) return KEY_PATTERN.test(typed) ? { apiKey: typed, isNew: true } : null;
  const saved = await loadSoftAi();
  return saved ? { apiKey: saved.apiKey, isNew: false } : null;
};

/** POST, so that a key being tried never lands in a URL. */
export const listSoftAiModels: RequestHandler = async (req, res) => {
  if (!isSuperAdmin(req, res)) return;
  try {
    const key = await softKeyOf(req.body);
    if (!key) return fail(res, HttpStatusCode.BadRequest, "Paste the full Soft AI key.");
    const { models, problem } = await softModels(key.apiKey);
    if (problem) return fail(res, HttpStatusCode.UnprocessableEntity, problem);
    return res.status(HttpStatusCode.Ok).json({ success: true, models });
  } catch (error) {
    return failed(res, "listing Soft AI models", error);
  }
};

/** Saves the model, and the key when one is given, and moves Dalal Chat to Soft AI. */
export const chooseSoftAi: RequestHandler = async (req, res) => {
  if (!isSuperAdmin(req, res)) return;
  try {
    const key = await softKeyOf(req.body);
    if (!key) return fail(res, HttpStatusCode.BadRequest, "Paste the full Soft AI key.");
    const { models, problem } = await softModels(key.apiKey);
    if (problem) return fail(res, HttpStatusCode.UnprocessableEntity, problem);
    const model = req.body?.model;
    if (!models.includes(model)) return fail(res, HttpStatusCode.BadRequest, "Choose a model from the list.");
    await saveSoftAi(model, key.isNew ? key.apiKey : undefined);
    await addHistory(req, `Dalal Chat set to Soft AI, model ${model}.`);
    return await sendStatus(res);
  } catch (error) {
    return failed(res, "saving Soft AI", error);
  }
};

export const removeSoftAi: RequestHandler = async (req, res) => {
  if (!isSuperAdmin(req, res)) return;
  try {
    await leaveSoftAi(true);
    await addHistory(req, "Soft AI key removed. Dalal Chat uses Gemini.");
    return await sendStatus(res);
  } catch (error) {
    return failed(res, "removing Soft AI", error);
  }
};

export const getAssistantSettings: RequestHandler = async (req, res) => {
  if (!isSuperAdmin(req, res)) return;
  try {
    return await sendStatus(res);
  } catch (error) {
    return failed(res, "reading", error);
  }
};

export const saveAssistantSettings: RequestHandler = async (req, res) => {
  if (!isSuperAdmin(req, res)) return;
  try {
    const apiKey = typeof req.body?.apiKey === "string" ? req.body.apiKey.trim() : "";
    if (!KEY_PATTERN.test(apiKey)) {
      return fail(res, HttpStatusCode.BadRequest, "Paste the full Gemini API key.");
    }
    if (!assistantChatLimiter.tryConsume(String(req.body.user._id))) {
      return fail(res, HttpStatusCode.TooManyRequests, "Please wait a minute and try again.");
    }
    const accepted = await checkKey(apiKey);
    if ("problem" in accepted) return fail(res, HttpStatusCode.UnprocessableEntity, accepted.problem);
    const model = modelToTry(await loadGeminiModel());
    let check = await checkModel(apiKey, model, "Key saved");
    // A model chosen with the old key must not lock the new key out.
    const useDefault = check.missing && model !== AUTO_CHECK_MODEL;
    if (useDefault) check = await checkModel(apiKey, AUTO_CHECK_MODEL, "Key saved");
    if ("problem" in check) return fail(res, HttpStatusCode.UnprocessableEntity, check.problem);
    if (useDefault) {
      await saveGeminiModel(null);
      check = { notice: `${check.notice ?? "Key saved."} This key cannot use ${model}, so the model is now chosen automatically.` };
    }
    await saveGeminiKey(apiKey, req.body.user._id);
    await addHistory(req, "Gemini API key saved.");
    return await sendStatus(res, check.notice);
  } catch (error) {
    return failed(res, "saving", error);
  }
};

export const removeAssistantSettings: RequestHandler = async (req, res) => {
  if (!isSuperAdmin(req, res)) return;
  try {
    await removeGeminiKey();
    await addHistory(req, "Gemini API key removed.");
    return await sendStatus(res);
  } catch (error) {
    return failed(res, "removing", error);
  }
};

export const listAssistantModels: RequestHandler = async (req, res) => {
  if (!isSuperAdmin(req, res)) return;
  try {
    const apiKey = await loadGeminiKey();
    if (!apiKey) return fail(res, HttpStatusCode.Conflict, "Add an API key first.");
    const sync = req.query.sync === "1";
    if (sync && !assistantChatLimiter.tryConsume(String(req.body.user._id))) {
      return fail(res, HttpStatusCode.TooManyRequests, "Please wait a minute and try again.");
    }
    try {
      const models = await listGeminiModels(apiKey, sync);
      const { tier } = await loadKeyQuota(apiKey);
      return res.status(HttpStatusCode.Ok).json({ success: true, models, prices: priceStatus(), keyTier: tier });
    } catch (error) {
      const e = failureOf("model list", error);
      return fail(res, HttpStatusCode.BadGateway, `Gemini did not send its model list (${label(e)}).`);
    }
  } catch (error) {
    return failed(res, "listing models", error);
  }
};

export const chooseAssistantModel: RequestHandler = async (req, res) => {
  if (!isSuperAdmin(req, res)) return;
  try {
    const model = typeof req.body?.model === "string" ? req.body.model.trim() : "";
    if (model === AUTO_MODEL) {
      await saveGeminiModel(null);
      await leaveSoftAi();
      wakeAllModels();
      await addHistory(req, "Gemini model set to automatic.");
      return await sendStatus(res);
    }
    if (!MODEL_PATTERN.test(model)) return fail(res, HttpStatusCode.BadRequest, "Choose a model from the list.");
    const apiKey = await loadGeminiKey();
    if (!apiKey) return fail(res, HttpStatusCode.Conflict, "Add an API key first.");
    if (!assistantChatLimiter.tryConsume(String(req.body.user._id))) {
      return fail(res, HttpStatusCode.TooManyRequests, "Please wait a minute and try again.");
    }
    const check = await checkModel(apiKey, model, "Model saved");
    if ("problem" in check) return fail(res, HttpStatusCode.UnprocessableEntity, check.problem);
    await saveGeminiModel(model);
    await leaveSoftAi();
    wakeAllModels();
    await addHistory(req, `Gemini model set to ${model}.`);
    return await sendStatus(res, check.notice);
  } catch (error) {
    return failed(res, "saving the model", error);
  }
};

/** One tiny request with the key and model in use, to see that chat works right now. */
export const testAssistantConnection: RequestHandler = async (req, res) => {
  if (!isSuperAdmin(req, res)) return;
  try {
    const soft = await loadSoftAi();
    if (soft?.model) {
      const startedAt = Date.now();
      const { problem } = await softModels(soft.apiKey);
      if (problem) return fail(res, HttpStatusCode.BadGateway, problem);
      return res.status(HttpStatusCode.Ok).json({ success: true, model: soft.model, durationMs: Date.now() - startedAt });
    }
    const [apiKey, choice] = await Promise.all([loadGeminiKey(), loadGeminiModel()]);
    const model = modelToTry(choice);
    if (!apiKey) return fail(res, HttpStatusCode.Conflict, "Add an API key first.");
    if (!assistantChatLimiter.tryConsume(String(req.body.user._id))) {
      return fail(res, HttpStatusCode.TooManyRequests, "Please wait a minute and try again.");
    }
    const startedAt = Date.now();
    try {
      await tryGeminiModel(apiKey, model);
      return res.status(HttpStatusCode.Ok).json({ success: true, model, durationMs: Date.now() - startedAt });
    } catch (error) {
      const e = failureOf("connection test", error);
      // Slow, busy or at its limit: the chat goes on with another model, so say which.
      if (e.status === undefined || e.status >= 500 || e.status === 429) {
        const backup = await findBackupModel(apiKey, model);
        if (backup) {
          const why = e.status === 429 ? "is at its usage limit" : "is slow or busy";
          return res.status(HttpStatusCode.Ok).json({
            success: true,
            model: backup,
            durationMs: Date.now() - startedAt,
            notice: `${model} ${why} right now, so Dalal Chat answers with ${backup}.`,
          });
        }
      }
      return fail(res, HttpStatusCode.BadGateway, `${model} did not answer (${label(e)}).`);
    }
  } catch (error) {
    return failed(res, "testing", error);
  }
};

const MAX_BUDGET_USD = 100_000;

/** The shop's own monthly budget; null removes it. It warns, it never stops the chat. */
export const setAssistantBudget: RequestHandler = async (req, res) => {
  if (!isSuperAdmin(req, res)) return;
  try {
    const raw = req.body?.monthlyBudgetUsd;
    if (raw !== null && !(typeof raw === "number" && raw >= 0.01 && raw <= MAX_BUDGET_USD)) {
      return fail(res, HttpStatusCode.BadRequest, "Enter a budget of at least $0.01.");
    }
    const usd = raw === null ? null : Math.round(raw * 100) / 100;
    await saveMonthlyBudget(usd);
    await addHistory(req, usd ? `Monthly Gemini budget set to $${usd}.` : "Monthly Gemini budget removed.");
    return res.status(HttpStatusCode.Ok).json({ success: true, monthlyBudgetUsd: usd });
  } catch (error) {
    return failed(res, "saving the budget", error);
  }
};
