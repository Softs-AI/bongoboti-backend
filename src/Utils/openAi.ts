import axios from "axios";

/**
 * The one place that talks to OpenAI. The API key (OPENAI_API_KEY) lives only
 * in the backend's environment: the storefront and the admin panel call our
 * own endpoints, which call this, so the key never reaches a browser.
 */

const CHAT_URL = "https://api.openai.com/v1/chat/completions";
const DEFAULT_TIMEOUT_MS = 120_000;

export class OpenAiError extends Error {
  status?: number;
  /** OpenAI is throttling us (or our quota ran out): try again later. */
  rateLimited: boolean;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "OpenAiError";
    this.status = status;
    this.rateLimited = status === 429;
  }
}

const apiKey = () => (process.env.OPENAI_API_KEY ?? "").trim();

export const isOpenAiConfigured = () => Boolean(apiKey());

const headers = () => ({
  "Content-Type": "application/json",
  Authorization: `Bearer ${apiKey()}`,
});

/** Reads OpenAI's error message, whether the body is JSON or a stream. */
const toOpenAiError = async (error: any): Promise<OpenAiError> => {
  if (axios.isCancel(error)) return new OpenAiError("Request cancelled", 499);
  const status: number | undefined = error?.response?.status;
  let data = error?.response?.data;
  if (data && typeof data.on === "function") {
    // A failed streaming request: its error body arrives as a stream.
    let raw = "";
    try {
      for await (const chunk of data) raw += chunk.toString();
      data = JSON.parse(raw);
    } catch {
      data = { error: { message: raw.slice(0, 300) } };
    }
  }
  const message =
    data?.error?.message || error?.message || "OpenAI request failed";
  return new OpenAiError(message, status);
};

/** One chat completion; returns OpenAI's response body. */
export const createChatCompletion = async (
  body: Record<string, unknown>,
  { signal, timeoutMs = DEFAULT_TIMEOUT_MS }: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<any> => {
  if (!isOpenAiConfigured()) throw new OpenAiError("OPENAI_API_KEY is not set", 503);
  try {
    const { data } = await axios.post(CHAT_URL, body, {
      headers: headers(),
      signal,
      timeout: timeoutMs,
    });
    return data;
  } catch (error) {
    throw await toOpenAiError(error);
  }
};

/**
 * A streamed chat completion: yields each chunk (`choices[0].delta`…) as
 * OpenAI sends it.
 */
export async function* streamChatCompletion(
  body: Record<string, unknown>,
  { signal }: { signal?: AbortSignal } = {},
): AsyncGenerator<any> {
  if (!isOpenAiConfigured()) throw new OpenAiError("OPENAI_API_KEY is not set", 503);

  let response;
  try {
    response = await axios.post(CHAT_URL, { ...body, stream: true }, {
      headers: headers(),
      signal,
      responseType: "stream",
      timeout: DEFAULT_TIMEOUT_MS,
    });
  } catch (error) {
    throw await toOpenAiError(error);
  }

  // Server-sent events: "data: {json}" lines, ending with "data: [DONE]".
  let buffer = "";
  try {
    for await (const chunk of response.data) {
      buffer += chunk.toString();
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const payload = trimmed.slice(5).trim();
        if (payload === "[DONE]") return;
        try {
          yield JSON.parse(payload);
        } catch {
          // A malformed line is skipped rather than ending the reply.
        }
      }
    }
  } catch (error) {
    throw await toOpenAiError(error);
  }
}
