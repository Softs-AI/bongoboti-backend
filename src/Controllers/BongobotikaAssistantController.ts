import { describeProduct, matchingValues } from "../Utils/attributeUtils";
import { getAttributes } from "../Utils/attributeStore";
import { RequestHandler } from "express";
import Product from "../Models/ProductsModel";
import { OpenAiError, isOpenAiConfigured, streamChatCompletion } from "../Utils/openAi";
import {
  isServerRequest,
  saveBongobotikaChatTurn,
  SERVER_KEY_HEADER,
} from "./BongobotikaChatController";

/*
|------------------------------------------------------------------------------
| POST /v1/bongobotika/assistant
|------------------------------------------------------------------------------
| Bongobotika's free-text shopping assistant. Moved here from the storefront's
| Next route so the OpenAI key lives only in the backend; the storefront's
| /api/assistant now just forwards to this.
|
| Takes the conversation so far and streams the reply back as NDJSON, one
| event per line:
|
|   {"type":"text","text":"…"}          a piece of the reply, in order
|   {"type":"products","products":[…]}  cards to render under the reply
|   {"type":"error","message":"…"}      the reply failed; show this instead
|   {"type":"done"}
|
| The model picks products through the tools below, which read our own
| database, so prices and stock are always the live ones and nothing is
| invented: show_products only accepts products a search or lookup in this
| same request returned.
*/

const MODEL = "gpt-5-mini";
/** Bounds one reply: a few searches, a detail lookup or two, then the cards. */
const MAX_TOOL_ROUNDS = 6;
const MAX_HISTORY_MESSAGES = 20;
const MAX_MESSAGE_CHARS = 1000;
const MAX_SEARCH_RESULTS = 12;
const MAX_SHOWN_PRODUCTS = 6;
const MAX_DETAIL_CHARS = 700;

/* ------------------------------- rate limit ------------------------------- */

/**
 * Every request is billed per token and the endpoint is public, so each
 * visitor gets a budget. In memory, so per process and reset on deploy —
 * enough to stop one browser looping.
 */
const RATE_LIMIT = { requests: 20, windowMs: 10 * 60 * 1000 };
const requestLog = new Map<string, number[]>();

const isRateLimited = (key: string) => {
  const now = Date.now();
  const recent = (requestLog.get(key) ?? []).filter(
    (at) => now - at < RATE_LIMIT.windowMs,
  );
  recent.push(now);
  requestLog.set(key, recent);
  if (requestLog.size > 5000) {
    requestLog.forEach((times, ip) => {
      if (times.every((at) => now - at >= RATE_LIMIT.windowMs)) requestLog.delete(ip);
    });
  }
  return recent.length > RATE_LIMIT.requests;
};

const header = (req: any, name: string) => {
  const value = req.headers[name];
  return (Array.isArray(value) ? value[0] : value) ?? "";
};

/**
 * Who is asking. The storefront's server forwards the visitor's IP, browser
 * and login with the shared server key; only then are those headers trusted.
 * A direct call is described by its own request.
 */
const visitorContext = (req: any) => {
  if (isServerRequest(req.headers[SERVER_KEY_HEADER])) {
    return {
      ip: header(req, "x-bongoboti-client-ip") || "unknown",
      userAgent: header(req, "x-bongoboti-client-ua"),
      accessToken: header(req, "x-bongoboti-client-token") || undefined,
      visitorId: header(req, "x-bongoboti-visitor-id") || undefined,
    };
  }
  const bearer = header(req, "authorization").replace(/^Bearer\s+/i, "");
  return {
    ip:
      header(req, "cf-connecting-ip") ||
      header(req, "x-real-ip") ||
      header(req, "x-forwarded-for").split(",")[0].trim() ||
      req.ip ||
      "unknown",
    userAgent: header(req, "user-agent"),
    accessToken: bearer || undefined,
    visitorId: undefined,
  };
};

/* --------------------------------- prompt -------------------------------- */

const SYSTEM_PROMPT = `You are Bongobotika, the shopping assistant on Bongoboti (bongoboti.com), an online shop in Bangladesh. Prices are in Bangladeshi Taka; write them as ৳1,300.

You help customers find products from Bongoboti's catalogue. Customers chat with you in a small widget on the site, often on a phone, so keep replies short: two to four sentences, plus product cards.

How to recommend products:
- Find products only with search_products. It matches keywords against product names, brands and attribute values, so turn the customer's need into short keywords. Search a few times with different keywords if the first search is too narrow.
- Use get_product_details when you need to know a product's attributes, or when the customer asks about a specific product.
- Then call show_products with your best 1 to 4 picks, best first. The customer sees each as a card with its price, Add to cart and Buy now. In your text, say briefly why each pick fits; don't repeat full names and prices, the cards show them.
- Recommend only products the tools returned. Never invent a product, price, offer or stock level. Prefer in-stock products; if your best match is out of stock, say so and offer an in-stock alternative.
- If nothing suitable is in the catalogue, say so plainly.

Answer general questions about the products (choosing, materials, care) helpfully, and suggest products when it would help. Colours can look slightly different on different screens; mention this when a customer is choosing a shade.

For orders, delivery, payment and returns, explain that you cannot see orders and point the customer to the Track Order page, or to Bongoboti's phone line +8801XXX-XXXXXX.

Reply in the language the customer writes in: Bangla, English or Banglish. Stay on topics related to shopping on Bongoboti; politely decline anything else.`;

/* ---------------------------------- tools --------------------------------- */

const ASSISTANT_TOOLS = [
  {
    type: "function",
    function: {
      name: "search_products",
      description:
        "Search the Bongoboti product database by keyword. Matching is on product name, brand and attribute values, so use short keywords rather than full sentences. Returns up to 12 products with ID, name, brand, category, price in BDT and stock. Search several times with different keywords when the first one is too narrow.",
      parameters: {
        type: "object",
        properties: { query: { type: "string", description: "Short keyword query, in English." } },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_product_details",
      description:
        "Get the full details of one product by its slug: its attributes and how to use it. Use it when choosing between products or when the customer asks about a specific one.",
      parameters: {
        type: "object",
        properties: { slug: { type: "string", description: "The product's slug from a search result." } },
        required: ["slug"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "show_products",
      description:
        "Show product cards to the customer, with Add to cart and Buy now buttons. Pass the IDs (like 'BB-P0022') of your best 1 to 4 picks, best first. Only IDs returned by search_products or get_product_details in this conversation turn are accepted. Call it once per reply, after you have chosen.",
      parameters: {
        type: "object",
        properties: {
          product_ids: { type: "array", items: { type: "string" }, description: "Product IDs to show, best first." },
        },
        required: ["product_ids"],
      },
    },
  },
];

type Card = {
  _id: string;
  id: string;
  slug: string;
  name: string;
  price: number;
  discountPrice: number;
  mainImageUrl: string;
  brand: string;
  productCategory: string;
  isAvailable: boolean;
  variants: string[];
};

const CARD_FIELDS =
  "_id id slug name price discountPrice mainImageUrl brand productCategory isAvailable variants";

const toCard = (p: any): Card => ({
  _id: String(p._id),
  id: p.id,
  slug: p.slug,
  name: p.name,
  price: p.price,
  discountPrice: p.discountPrice,
  mainImageUrl: p.mainImageUrl,
  brand: p.brand,
  productCategory: p.productCategory,
  isAvailable: Boolean(p.isAvailable),
  variants: (p.variants ?? []).map(String),
});

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Product copy is stored as HTML; the model only needs the words. */
const plainText = (value: unknown) =>
  typeof value === "string"
    ? value.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_DETAIL_CHARS)
    : undefined;

type ToolOutcome = { content: string; isError?: boolean; shown?: Card[] };

const runTool = async (
  name: string,
  args: Record<string, unknown>,
  known: Map<string, Card>,
): Promise<ToolOutcome> => {
  try {
    if (name === "search_products") {
      const query = typeof args.query === "string" ? args.query.trim().slice(0, 100) : "";
      if (!query) return { content: "query must be a non-empty string", isError: true };

      // Same matching as the site search: every word, in any field.
      const words = query.split(/\s+/).filter(Boolean).map(escapeRegex);
      const attributes = await getAttributes();
      const filter = {
        $and: words.map((word) => ({
          $or: [
            { name: { $regex: word, $options: "i" } },
            { brand: { $regex: word, $options: "i" } },
            { optionIds: { $in: matchingValues(word, attributes).map((m) => m.value._id) } },
          ],
        })),
      };
      const [total, results] = await Promise.all([
        Product.countDocuments(filter),
        // In stock first: a stocked alternative is a better first pick.
        Product.find(filter).sort({ isAvailable: -1 }).limit(MAX_SEARCH_RESULTS).select(CARD_FIELDS).lean(),
      ]);
      results.forEach((p: any) => known.set(p.id, toCard(p)));
      if (!results.length) {
        return { content: `No products matched "${query}". Try a broader keyword.` };
      }
      return {
        content: JSON.stringify({
          total_matches: total,
          products: results.map((p: any) => ({
            id: p.id,
            slug: p.slug,
            name: p.name,
            brand: p.brand,
            category: p.productCategory,
            price_bdt: p.discountPrice || p.price,
            in_stock: Boolean(p.isAvailable),
          })),
        }),
      };
    }

    if (name === "get_product_details") {
      const slug = typeof args.slug === "string" ? args.slug.trim() : "";
      if (!slug) return { content: "slug must be a non-empty string", isError: true };
      const p: any = await Product.findOne({ slug }).select("-buyingPrice").lean();
      if (!p?.id) return { content: `No product with slug "${slug}".`, isError: true };
      known.set(p.id, toCard(p));
      return {
        content: JSON.stringify({
          id: p.id,
          name: p.name,
          brand: p.brand,
          category: p.productCategory,
          price_bdt: p.discountPrice || p.price,
          in_stock: Boolean(p.isAvailable),
          attributes: describeProduct(p.optionIds, await getAttributes()).map((a) => ({
            name: a.name,
            values: a.values.map((v) => v.name),
          })),
          details: plainText(p.details ?? p.productDescription),
          how_to_use: plainText(p.howToUse),
        }),
      };
    }

    if (name === "show_products") {
      const ids = Array.isArray(args.product_ids)
        ? args.product_ids.filter((id): id is string => typeof id === "string")
        : [];
      const shown = [...new Set(ids)]
        .map((id) => known.get(id))
        .filter((p): p is Card => Boolean(p))
        .slice(0, MAX_SHOWN_PRODUCTS);
      const unknown = ids.filter((id) => !known.has(id));
      if (!shown.length) {
        return {
          content:
            "None of those IDs came from a search in this turn, so nothing was shown. Search first, then show IDs from the results.",
          isError: true,
        };
      }
      return {
        content: `Shown to the customer: ${shown.map((p) => `${p.id} ${p.name}`).join("; ")}.${
          unknown.length ? ` Not shown (not from a search): ${unknown.join(", ")}.` : ""
        }`,
        shown,
      };
    }

    return { content: `Unknown tool: ${name}`, isError: true };
  } catch (error) {
    console.error(`Assistant tool ${name} failed:`, error);
    return {
      content: "The product service did not answer. Apologise and suggest browsing the shop.",
      isError: true,
    };
  }
};

/* -------------------------------- handler -------------------------------- */

type Msg = { role: string; content: any; tool_calls?: any[]; tool_call_id?: string };

/** Accepts only what the widget sends: alternating text turns, ending on the customer. */
const parseHistory = (body: any): Msg[] | null => {
  const messages = body?.messages;
  if (!Array.isArray(messages) || !messages.length) return null;
  const history = messages
    .slice(-MAX_HISTORY_MESSAGES)
    .filter(
      (m: any) =>
        (m?.role === "user" || m?.role === "assistant") &&
        typeof m.content === "string" &&
        m.content.trim().length > 0,
    );
  while (history[0]?.role === "assistant") history.shift();
  if (!history.length || history[history.length - 1].role !== "user") return null;
  return history.map((m: any) => ({ role: m.role, content: m.content.slice(0, MAX_MESSAGE_CHARS) }));
};

const readString = (body: any, key: string, max: number) =>
  typeof body?.[key] === "string" ? body[key].slice(0, max) : "";

const parseArguments = (raw: string): Record<string, unknown> => {
  try {
    return JSON.parse(raw || "{}");
  } catch {
    return {};
  }
};

export const bongobotikaAssistant: RequestHandler = async (req, res) => {
  if (!isOpenAiConfigured()) {
    return res.status(503).json({ message: "The assistant is not configured." });
  }
  const context = visitorContext(req);
  if (isRateLimited(context.ip)) {
    return res.status(429).json({
      message: "You've sent a lot of messages. Please try again in a few minutes.",
    });
  }

  const rawBody = req.body ?? {};
  const parsed = parseHistory(rawBody);
  if (!parsed) return res.status(400).json({ message: "Invalid conversation." });

  const messages: Msg[] = [{ role: "system", content: SYSTEM_PROMPT }, ...parsed];

  // Stop billing for a reply nobody is reading any more.
  const abort = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) abort.abort();
  });

  res.status(200);
  res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
  // no-transform: keeps the compression middleware from buffering the stream.
  res.setHeader("Cache-Control", "no-store, no-transform");
  // Caddy/nginx would otherwise buffer the stream and deliver it all at once.
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  const send = (event: Record<string, unknown>) => {
    if (!res.writableEnded) res.write(`${JSON.stringify(event)}\n`);
  };

  const startedAt = Date.now();
  const userTurns = Array.isArray(rawBody.messages)
    ? rawBody.messages.filter((m: any) => m?.role === "user").length
    : 0;
  const log = {
    replyText: "",
    products: [] as Card[],
    toolCalls: [] as { name: string; query?: string; slug?: string; isError?: boolean }[],
    status: "completed" as "completed" | "refused" | "error" | "aborted",
    errorMessage: "",
  };
  // Products found by this request's searches — the allowlist for cards.
  const known = new Map<string, Card>();

  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      let text = "";
      let refusal = "";
      const pending: { id: string; name: string; arguments: string }[] = [];

      for await (const chunk of streamChatCompletion(
        {
          model: MODEL,
          messages,
          tools: ASSISTANT_TOOLS,
          // Chat replies don't need deep reasoning; low effort keeps them fast.
          reasoning_effort: "low",
          max_completion_tokens: 16000,
        },
        { signal: abort.signal },
      )) {
        const delta = chunk?.choices?.[0]?.delta;
        if (!delta) continue;
        if (delta.content) {
          text += delta.content;
          log.replyText += delta.content;
          send({ type: "text", text: delta.content });
        }
        if (delta.refusal) refusal += delta.refusal;
        (delta.tool_calls ?? []).forEach((part: any) => {
          const call = (pending[part.index] ??= { id: "", name: "", arguments: "" });
          if (part.id) call.id = part.id;
          if (part.function?.name) call.name += part.function.name;
          if (part.function?.arguments) call.arguments += part.function.arguments;
        });
      }

      if (refusal) {
        const declined =
          "\n\nSorry, I can't help with that. I'm happy to help you find a product though!";
        log.replyText += declined;
        log.status = "refused";
        send({ type: "text", text: declined });
        break;
      }

      const toolCalls = pending.filter((call) => call?.id && call.name);
      if (!toolCalls.length) break;

      messages.push({
        role: "assistant",
        content: text || null,
        tool_calls: toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: call.arguments },
        })),
      });

      // Independent lookups, so they run together; each result is its own message.
      const callArgs = toolCalls.map((call) => parseArguments(call.arguments));
      const outcomes = await Promise.all(
        toolCalls.map((call, index) => runTool(call.name, callArgs[index], known)),
      );
      outcomes.forEach((outcome, index) => {
        const args = callArgs[index];
        log.toolCalls.push({
          name: toolCalls[index].name,
          query: typeof args.query === "string" ? args.query : undefined,
          slug: typeof args.slug === "string" ? args.slug : undefined,
          isError: outcome.isError,
        });
        if (outcome.shown?.length) {
          log.products.push(...outcome.shown);
          send({ type: "products", products: outcome.shown });
        }
        messages.push({
          role: "tool",
          tool_call_id: toolCalls[index].id,
          content: outcome.isError ? `Error: ${outcome.content}` : outcome.content,
        });
      });
    }
    send({ type: "done" });
  } catch (error) {
    if (!abort.signal.aborted) {
      console.error("Assistant request failed:", (error as Error)?.message);
      const message =
        error instanceof OpenAiError && error.rateLimited
          ? "I'm getting a lot of questions right now. Please try again in a minute."
          : "Sorry, something went wrong on our side. Please try again.";
      log.status = "error";
      log.errorMessage = message;
      send({ type: "error", message });
    }
  } finally {
    if (abort.signal.aborted && log.status === "completed") log.status = "aborted";
    if (!res.writableEnded) res.end();

    // Recorded after the reply; a logging failure never touches the customer.
    const sessionId = readString(rawBody, "sessionId", 100);
    if (sessionId) {
      void saveBongobotikaChatTurn({
        sessionId,
        turnIndex: Math.max(userTurns - 1, 0),
        userMessage: parsed[parsed.length - 1].content,
        assistantMessage: log.replyText,
        products: log.products,
        toolCalls: log.toolCalls,
        status: log.status,
        errorMessage: log.errorMessage,
        model: MODEL,
        latencyMs: Date.now() - startedAt,
        pageUrl: readString(rawBody, "pageUrl", 500),
        ...context,
      }).catch((error) => console.error("Bongobotika chat log failed:", error?.message));
    }
  }
};
