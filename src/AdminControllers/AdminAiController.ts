import { RequestHandler } from "express";
import { createChatCompletion, OpenAiError } from "../Utils/openAi";

/**
 * POST /v1/admin/ai/chat — the admin panel's AI tools (product auto-fill, the
 * landing-page creator) send their prompt here instead of calling OpenAI from
 * the browser, so the API key stays on the server. Admins only.
 *
 * Body: { messages, model?, temperature?, response_format? }
 * Answers with the model's reply text in `result.content`.
 */

const ALLOWED_MODELS = ["gpt-4.1-mini", "gpt-4.1", "gpt-4o-mini", "gpt-5-mini"];
const DEFAULT_MODEL = "gpt-4.1-mini";
const MAX_MESSAGES = 20;
const MAX_TOTAL_CHARS = 60_000;

export const adminAiChat: RequestHandler = async (req, res) => {
  const { messages, model, temperature, response_format } = req.body ?? {};

  const valid =
    Array.isArray(messages) &&
    messages.length > 0 &&
    messages.length <= MAX_MESSAGES &&
    messages.every(
      (m: any) =>
        ["system", "user", "assistant"].includes(m?.role) &&
        typeof m?.content === "string",
    );
  if (!valid) {
    return res.status(400).json({ success: false, message: "Invalid messages" });
  }
  const totalChars = messages.reduce(
    (sum: number, m: any) => sum + m.content.length,
    0,
  );
  if (totalChars > MAX_TOTAL_CHARS) {
    return res.status(413).json({ success: false, message: "The prompt is too long" });
  }

  const chosenModel = ALLOWED_MODELS.includes(model) ? model : DEFAULT_MODEL;
  const body: Record<string, unknown> = {
    model: chosenModel,
    messages: messages.map((m: any) => ({ role: m.role, content: m.content })),
  };
  // gpt-5 models only take the default temperature.
  if (typeof temperature === "number" && !chosenModel.startsWith("gpt-5")) {
    body.temperature = Math.min(2, Math.max(0, temperature));
  }
  if (response_format && typeof response_format === "object") {
    body.response_format = response_format;
  }

  try {
    const data = await createChatCompletion(body);
    const content = data?.choices?.[0]?.message?.content;
    if (!content) {
      return res
        .status(502)
        .json({ success: false, message: "The AI returned an empty response" });
    }
    return res.status(200).json({
      success: true,
      message: "AI response generated",
      result: { content, model: chosenModel, usage: data?.usage ?? null },
    });
  } catch (error) {
    const status =
      error instanceof OpenAiError
        ? error.rateLimited
          ? 429
          : error.status === 503
            ? 503
            : 502
        : 500;
    const message =
      error instanceof OpenAiError
        ? error.status === 503
          ? "AI is not configured on the server (OPENAI_API_KEY)"
          : error.rateLimited
            ? "The AI is busy right now. Please try again in a minute."
            : `AI request failed: ${error.message}`
        : "AI request failed";
    return res.status(status).json({ success: false, message });
  }
};
