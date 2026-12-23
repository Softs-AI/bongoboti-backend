import { GEMINI_MODEL } from "../Config";
import { MAX_CARD_ROWS, MAX_CARDS_PER_REPLY } from "./cards";
import {
  createPrivacyVault,
  hasPlaceholder,
  type PrivacyVault,
  type PrivateCopy,
} from "./privacy";
import { buildSystemPrompt } from "./systemPrompt";
import { describeAction, type PendingActionCard } from "./actionPreview";
import { executeTool, prepareTool, toOpenAiTools } from "./toolRegistry";
import { MAX_PRODUCT_CARDS } from "./tools/display";
import type {
  AssistantTool,
  ChatCard,
  CustomerCard,
  OrderCard,
  ProductCardData,
  RowPick,
  ToolContext,
} from "./types";

/** The slice of the `openai` client the loop needs, so tests can pass a fake. */
export type OpenAiLike = {
  chat: { completions: { create(args: any): Promise<any> } };
};

export interface ChatToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
  /**
   * Provider data that must go back unchanged with the call. Gemini puts its
   * `google.thought_signature` here, and Gemini 3+ rejects the next request
   * (4xx) when a function call comes back without it. OpenAI never sends it.
   */
  extra_content?: Record<string, unknown>;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: ChatToolCall[];
  tool_call_id?: string;
}

export interface AgentTurnResult {
  /** For the merchant's screen: the real values are in it. */
  reply: string;
  /** Both texts of this turn as the model saw them, for storing and replaying. */
  privateCopy: { user: PrivateCopy; reply: PrivateCopy };
  /** Messages produced by this turn (user message first), as the model saw them. */
  messages: ChatMessage[];
  toolCalls: { name: string; args: string; ok: boolean }[];
  /** Products the model chose to show as cards (show_products). */
  products?: ProductCardData[];
  /** Orders, customers, sales, ... shown as cards under the reply. */
  cards?: ChatCard[];
  /** Notes the model asked to keep about the merchant (remember_preference). */
  notes?: string[];
  /**
   * A write that waits for the merchant's Yes (confirmWrites): the tool, its
   * validated arguments with the real values, and the card to show. The caller
   * stores it; nothing was changed yet.
   */
  action?: {
    tool: string;
    args: Record<string, unknown>;
    card: Omit<PendingActionCard, "id" | "status">;
  };
}

export const DEFAULT_MAX_STEPS = 8;
export const MAX_TOOL_EXECUTIONS_PER_TURN = 8;
const MAX_LOGGED_ARGS = 500;
const MAX_RESULT_CHARS = 20000;

// Fixed replies are English plus a short Bangla line. When a write tool has
// already run this turn, a plain "try again" would make the merchant re-send
// and the model could repeat the write, so those paths say to check first.
const REPLY_BAD_SETUP =
  "Gemini refused the request. A super admin should check the API key and the model in Dalal Chat settings.\n" +
  "Gemini অনুরোধটি নেয়নি। সুপার অ্যাডমিন Dalal Chat-এর সেটিংসে API key ও মডেল ঠিক আছে কি না দেখে নিন।";
const REPLY_QUOTA =
  "The Gemini usage limit is reached. Wait a minute and try again; if it continues, check the quota or billing of the key.\n" +
  "Gemini-র ব্যবহারের সীমা শেষ। এক মিনিট পরে চেষ্টা করুন; তাতেও না হলে কী-টির কোটা বা বিলিং দেখুন।";
const REPLY_BUSY =
  "Gemini is overloaded or not answering right now. Please try again in a few minutes.\n" +
  "Gemini এখন ব্যস্ত, উত্তর দিচ্ছে না। কয়েক মিনিট পরে আবার চেষ্টা করুন।";
const REPLY_ERROR =
  "Sorry, I couldn't process that right now. Please try again in a moment.\n" +
  "দুঃখিত, এখন এটি করা যাচ্ছে না। একটু পরে আবার চেষ্টা করুন।";
const REPLY_EMPTY =
  "Sorry, I didn't get that. Could you say it again?\n" +
  "দুঃখিত, বুঝতে পারিনি। আবার বলবেন?";
const REPLY_AFTER_WRITE =
  "Sorry, something went wrong. Some actions may already have been done, so please check the list before asking again.\n" +
  "দুঃখিত, কিছু সমস্যা হয়েছে। কিছু কাজ হয়তো আগেই হয়ে গেছে, আবার বলার আগে তালিকাটি দেখে নিন।";
const REPLY_CONFIRM =
  "Please check the card below. Tap Yes to do it, or No to leave it.\n" +
  "নিচের কার্ডটি দেখে নিন। ঠিক থাকলে হ্যাঁ চাপুন, না চাইলে না চাপুন।";
const STAGED_RESULT = {
  status: "waiting_for_merchant",
  note: "NOT done yet. The merchant now sees this change on a card with Yes and No buttons; it runs only if they tap Yes. In one or two short sentences say what will happen and ask them to tap হ্যাঁ (Yes) on the card. Do not say it is done.",
};
const ONE_ACTION_ERROR =
  "Only one change can wait for the merchant's Yes at a time, and one is already waiting. Do not stage another this turn: tell the merchant what you will do next once they confirm this one.";
const REPLY_STEP_LIMIT =
  "Sorry, I couldn't finish that in one go. Some steps may already have been done, so please check before asking again.\n" +
  "দুঃখিত, একবারে শেষ করতে পারিনি। কিছু কাজ হয়তো আগেই হয়ে গেছে, আবার বলার আগে দেখে নিন।";

const LIMIT_ERROR =
  "The per-message action limit was reached, so this call was NOT run. " +
  "Stop calling tools now. Tell the merchant what has been done and what remains, " +
  "and suggest they send the rest in a separate message.";

/**
 * Tool output is shop data and may contain text written by customers or
 * attackers. Escaping every `<` as the JSON escape `\u003c` keeps the JSON
 * valid and makes it impossible for the data to contain a closing
 * `</tool_result>` (or a forged opening tag).
 */
const REWRITE_REQUEST =
  "Your last reply has a code in double square brackets that you were not given. Write the same reply again in the same language. Use only placeholders copied exactly from the tool results; where there is none, use plain words. Reply with the text only.";

export const wrapToolResult = (result: unknown): string => {
  let json = JSON.stringify(result) ?? "null";
  if (json.length > MAX_RESULT_CHARS) {
    json = json.slice(0, MAX_RESULT_CHARS) + "...[truncated]";
  }
  return `<tool_result untrusted="true">${json.replace(/</g, "\\u003c")}</tool_result>`;
};

const canonicalize = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.keys(value as object)
      .sort()
      .reduce<Record<string, unknown>>((acc, key) => {
        acc[key] = canonicalize((value as Record<string, unknown>)[key]);
        return acc;
      }, {});
  }
  return value;
};

const writeCallKey = (name: string, rawArgs: string): string => {
  let args: string;
  try {
    args = JSON.stringify(canonicalize(JSON.parse(rawArgs || "{}")));
  } catch {
    args = rawArgs;
  }
  return `${name}\u0000${args}`;
};

/**
 * Collects the cards of one turn: at most one per kind, in the order they were
 * first shown. Two lookups of the same kind become one list.
 */
const createCardShelf = () => {
  const shown = new Map<ChatCard["kind"], ChatCard>();
  const orders = new Map<string, OrderCard>();
  const customers = new Map<string, CustomerCard>();

  const remember = (card: ChatCard) => {
    if (card.kind === "orders") card.items.forEach((o) => orders.set(o.id, o));
    if (card.kind === "order") orders.set(card.order.id, card.order);
    if (card.kind === "customers") {
      card.items.forEach((c) => customers.set(c.id, c));
    }
    if (card.kind === "customer") customers.set(card.customer.id, card.customer);
  };

  const joined = <T extends { id: string }>(a: T[], b: T[]): T[] => [
    ...new Map([...a, ...b].map((row) => [row.id, row])).values(),
  ].slice(0, MAX_CARD_ROWS);

  const put = (card: ChatCard): boolean => {
    const before = shown.get(card.kind);
    if (!before && shown.size >= MAX_CARDS_PER_REPLY) return false;
    if (before?.kind === "orders" && card.kind === "orders") {
      shown.set("orders", {
        kind: "orders",
        items: joined(before.items, card.items),
      });
    } else if (before?.kind === "customers" && card.kind === "customers") {
      shown.set("customers", {
        kind: "customers",
        items: joined(before.items, card.items),
      });
    } else if (
      before?.kind === "order" &&
      card.kind === "order" &&
      before.order.id !== card.order.id
    ) {
      // Several single orders read in one turn are a list, not one detail.
      shown.delete("order");
      return put({ kind: "orders", items: [before.order, card.order] });
    } else {
      shown.set(card.kind, card);
    }
    return true;
  };

  return {
    list: () => [...shown.values()],
    offer(card: ChatCard, quiet?: boolean): boolean {
      remember(card);
      if (quiet || ("items" in card && card.items.length === 0)) return false;
      return put(card);
    },
    showRows(kind: "orders" | "customers", pick: RowPick): number {
      const choose = <T extends { id: string }>(
        seen: Map<string, T>,
        amountOf: (row: T) => number,
      ): T[] =>
        (pick.ids
          ? [...new Set(pick.ids.map((v) => String(v).toLowerCase()))].flatMap(
              (id) => seen.get(id) ?? [],
            )
          : [...seen.values()]
        )
          .filter(
            (row) =>
              amountOf(row) >= (pick.minAmount ?? -Infinity) &&
              amountOf(row) <= (pick.maxAmount ?? Infinity),
          )
          .slice(0, MAX_CARD_ROWS);
      if (kind === "orders") {
        const items = choose(orders, (o) => o.total ?? 0);
        if (items.length) shown.set("orders", { kind: "orders", items });
        return items.length;
      }
      const items = choose(customers, (c) => c.spent);
      if (items.length) shown.set("customers", { kind: "customers", items });
      return items.length;
    },
  };
};

/** Stored history is text only; accept user/assistant strings, drop the rest. */
const sanitizeHistory = (history: unknown): ChatMessage[] => {
  if (!Array.isArray(history)) return [];
  const out: ChatMessage[] = [];
  for (const m of history) {
    if (!m || typeof m !== "object") continue;
    const { role, content } = m as { role?: unknown; content?: unknown };
    if ((role !== "user" && role !== "assistant") || typeof content !== "string") {
      continue;
    }
    if (content.trim() === "") continue;
    out.push({ role, content });
  }
  return out;
};

// A database id (Mongo ObjectId): 24 hex characters standing alone.
const OBJECT_ID = /(?<![0-9a-z])[0-9a-f]{24}(?![0-9a-z])/i;
const OBJECT_ID_INLINE =
  /[ \t]*[([]?[ \t]*(?:(?:id|আইডি)[ \t]*[:：]?[ \t]*)?(?<![0-9a-z])[0-9a-f]{24}(?![0-9a-z])[ \t]*[)\]]?/gi;

/**
 * The merchant never needs a database id, and the prompt says so; this keeps
 * one out of a reply when the model writes it anyway. A line that is only a
 * label and an id ("ক্যাটাগরি আইডি: 6b28…") goes; an id inside a sentence is
 * cut out of it.
 */
export const stripInternalIds = (reply: string): string => {
  if (!OBJECT_ID.test(reply)) return reply;
  const lines = reply.split("\n").flatMap((line) => {
    if (!OBJECT_ID.test(line)) return [line];
    // Only a label is left once the id goes ("Category ID:", "- আইডি:").
    const label = line
      .replace(new RegExp(OBJECT_ID.source, "gi"), "")
      .replace(/[\s:：\-–—•*()[\]]+$/, "")
      .trim();
    if (!label || (label.length <= 30 && /(id|আইডি)$/i.test(label))) {
      return [];
    }
    const rest = line.replace(OBJECT_ID_INLINE, "").replace(/[\s:：\-–—•]+$/, "");
    return [rest.replace(/[ \t]{2,}/g, " ")];
  });
  return lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
};

const logToolCall = (
  log: AgentTurnResult["toolCalls"],
  name: string,
  rawArgs: string,
  ok: boolean,
) => log.push({ name, args: rawArgs.slice(0, MAX_LOGGED_ARGS), ok });

const replyForModelError = (status?: number): string => {
  if (status === 429 || status === 402) return REPLY_QUOTA;
  if (status !== undefined && status >= 500) return REPLY_BUSY;
  // A bad key is answered 400 or 401, an unknown model 404.
  return status !== undefined ? REPLY_BAD_SETUP : REPLY_ERROR;
};

export const runAgentTurn = async (input: {
  history: ChatMessage[];
  userMessage: string;
  tools: AssistantTool[];
  ctx: ToolContext;
  client: OpenAiLike;
  /** The model to call; defaults to the configured `GEMINI_MODEL`. */
  model?: string;
  maxSteps?: number;
  shopName?: string;
  /** What the assistant remembers about this merchant (see memory.ts). */
  memoryBrief?: string;
  /** How they want to be answered (see personal.ts). */
  personalBrief?: string;
  /** Cards the last replies put on screen (see describeCards). */
  screenBrief?: string;
  replyLanguage?: "bangla" | "banglish" | "english";
  /** Holds the private values; seeded by the caller from earlier messages. */
  vault?: PrivacyVault;
  /**
   * Writes do not run: the first valid one is returned as `action` for the
   * merchant to confirm with Yes/No, and the model is told it is not done.
   */
  confirmWrites?: boolean;
}): Promise<AgentTurnResult> => {
  const { tools, client } = input;
  // Everything that goes into a request passes through the vault here, in this
  // one place, whatever the caller did before.
  const vault = input.vault ?? createPrivacyVault();
  const safeUserMessage = vault.protectText(input.userMessage);

  // Display data stays out of the model's context: read tools record the
  // products they fetched, show_products picks the cards.
  const seenProducts = new Map<string, ProductCardData>();
  let productCards: ProductCardData[] = [];
  const cardShelf = createCardShelf();
  const notes: string[] = [];
  const ctx: ToolContext = {
    ...input.ctx,
    hide: vault.hide,
    present: {
      sawProducts(cards) {
        for (const card of cards) seenProducts.set(card.id.toLowerCase(), card);
      },
      showProducts(ids) {
        const picked: ProductCardData[] = [];
        for (const id of ids) {
          const card = seenProducts.get(String(id).toLowerCase());
          if (card && !picked.includes(card)) picked.push(card);
        }
        if (picked.length) productCards = picked.slice(0, MAX_PRODUCT_CARDS);
        return picked.length;
      },
      offer: cardShelf.offer,
      showRows: cardShelf.showRows,
    },
  };
  const maxSteps =
    Number.isInteger(input.maxSteps) && (input.maxSteps as number) > 0
      ? (input.maxSteps as number)
      : DEFAULT_MAX_STEPS;

  const turn: ChatMessage[] = [{ role: "user", content: safeUserMessage }];
  const toolCalls: AgentTurnResult["toolCalls"] = [];

  const system: ChatMessage = {
    role: "system",
    content: buildSystemPrompt({
      shopName: String(vault.hide("shop", input.shopName) ?? ""),
      memoryBrief: vault.protectText(input.memoryBrief ?? ""),
      personalBrief: vault.protectText(input.personalBrief ?? ""),
      screenBrief: vault.protectData(input.screenBrief ?? ""),
      ...(input.replyLanguage ? { replyLanguage: input.replyLanguage } : {}),
    }),
  };
  const prior = sanitizeHistory(input.history).map((m) => ({
    ...m,
    // A made-up code in an old reply would teach the model to write it again.
    content: vault.protectText(
      m.role === "assistant" ? vault.dropUnknownCodes(m.content ?? "") : (m.content ?? ""),
    ),
  }));
  const openAiTools = tools.length > 0 ? toOpenAiTools(tools) : undefined;

  // Write tools: once per tool-call id, once per identical name+args, never retried.
  const seenWriteIds = new Set<string>();
  const seenWriteKeys = new Set<string>();
  let executions = 0;
  let writeRan = false;
  let staged: AgentTurnResult["action"];

  const finish = (raw: string): AgentTurnResult => {
    const clean = stripInternalIds(raw) || raw;
    const safeReply = vault.dropUnknownCodes(clean) || REPLY_EMPTY;
    const cards = cardShelf.list();
    return {
      reply: vault.reveal(safeReply),
      privateCopy: {
        user: vault.copyOf(safeUserMessage),
        reply: vault.copyOf(safeReply),
      },
      messages: turn,
      toolCalls,
      ...(productCards.length ? { products: productCards } : {}),
      ...(cards.length ? { cards } : {}),
      ...(notes.length ? { notes } : {}),
      ...(staged ? { action: staged } : {}),
    };
  };

  /** Asks once for the same reply without codes the model made up. */
  const rewrite = async (reply: string): Promise<string> => {
    try {
      const response = await client.chat.completions.create({
        model: input.model || GEMINI_MODEL,
        messages: [
          system,
          ...prior,
          ...turn,
          { role: "assistant", content: reply },
          { role: "user", content: REWRITE_REQUEST },
        ],
        ...(openAiTools ? { tools: openAiTools, tool_choice: "none" } : {}),
      });
      const text = response?.choices?.[0]?.message?.content;
      return typeof text === "string" ? text.trim() : "";
    } catch {
      return "";
    }
  };

  for (let step = 0; step < maxSteps; step++) {
    let message: any;
    try {
      const response = await client.chat.completions.create({
        model: input.model || GEMINI_MODEL,
        messages: [system, ...prior, ...turn],
        ...(openAiTools ? { tools: openAiTools, tool_choice: "auto" } : {}),
      });
      message = response?.choices?.[0]?.message;
    } catch (error: any) {
      // Never surface the SDK error to the merchant: it can carry request
      // details. The log gets only what kind of failure it was, so a broken
      // provider shows up in the server log instead of as a vague reply.
      console.error(
        `assistant: model call failed step=${step} status=${error?.status ?? "none"} ` +
          `reason=${error?.reason ?? "none"} name=${error?.name ?? "?"} code=${error?.code ?? error?.cause?.code ?? "none"}`,
      );
      const reply = writeRan ? REPLY_AFTER_WRITE : staged ? REPLY_CONFIRM : replyForModelError(error?.status);
      turn.push({ role: "assistant", content: reply });
      return finish(reply);
    }

    const content =
      typeof message?.content === "string" ? message.content.trim() : "";
    const rawCalls: any[] = Array.isArray(message?.tool_calls)
      ? message.tool_calls
      : [];

    if (rawCalls.length === 0) {
      let reply = vault.fixCodes(content);
      if (reply && vault.hasUnknownCode(reply)) {
        reply = vault.fixCodes((await rewrite(reply)) || reply);
      }
      reply ||= writeRan ? REPLY_AFTER_WRITE : staged ? REPLY_CONFIRM : REPLY_EMPTY;
      turn.push({ role: "assistant", content: reply });
      return finish(reply);
    }

    const normalized = rawCalls.map((c, i) => ({
      id: String(c?.id ?? `call_${step}_${i}`),
      isFunction: c?.type === "function" && typeof c?.function?.name === "string",
      name: String(c?.function?.name ?? c?.custom?.name ?? "unknown"),
      args:
        typeof c?.function?.arguments === "string" ? c.function.arguments : "",
      extra:
        c?.extra_content && typeof c.extra_content === "object"
          ? (c.extra_content as Record<string, unknown>)
          : undefined,
    }));

    turn.push({
      role: "assistant",
      content: content || null,
      tool_calls: normalized.map((c) => ({
        id: c.id,
        type: "function" as const,
        function: { name: c.name, arguments: c.args },
        ...(c.extra ? { extra_content: c.extra } : {}),
      })),
    });

    const runCall = async (
      call: (typeof normalized)[number],
    ): Promise<Awaited<ReturnType<typeof executeTool>>> => {
      const isWrite = tools.find((t) => t.name === call.name)?.tier === "write";
      const writeKey = isWrite ? writeCallKey(call.name, call.args) : "";

      if (!call.isFunction) {
        return { ok: false, error: "Unsupported tool call type" };
      }
      if (isWrite && (seenWriteIds.has(call.id) || seenWriteKeys.has(writeKey))) {
        return {
          ok: false,
          error:
            "This action was already run in this conversation turn and is not repeated. Do not retry it; tell the user what happened.",
        };
      }
      if (executions >= MAX_TOOL_EXECUTIONS_PER_TURN) {
        return { ok: false, error: LIMIT_ERROR };
      }
      executions++;
      if (call.name === "remember_preference" && hasPlaceholder(call.args)) {
        return { ok: false, error: "Never save customers or private figures." };
      }
      const real = vault.revealArgs(call.args, { write: isWrite });
      if (!real.ok) return { ok: false, error: real.error };
      if (isWrite && input.confirmWrites) {
        if (staged) return { ok: false, error: ONE_ACTION_ERROR };
        const prepared = prepareTool(tools, call.name, real.args);
        if (!prepared.ok) return prepared;
        // A batch looks up what it will touch, for the card only: the list
        // (customers, totals) never reaches the model, and Yes acts on exactly
        // the records it shows.
        let preview: Awaited<ReturnType<NonNullable<typeof prepared.tool.preview>>> | undefined;
        if (prepared.tool.preview) {
          try {
            preview = await prepared.tool.preview(prepared.args, ctx);
          } catch (err) {
            const message = err instanceof Error ? err.message : "";
            return { ok: false, error: message.slice(0, 200) || "Could not look up what this would change." };
          }
        }
        const args = preview?.args ?? prepared.args;
        seenWriteIds.add(call.id);
        seenWriteKeys.add(writeKey);
        staged = {
          tool: call.name,
          args,
          card: describeAction(call.name, args, {
            productName: (id) => seenProducts.get(id.toLowerCase())?.name,
            items: preview?.items,
            danger: prepared.tool.danger,
          }),
        };
        return { ok: true, data: STAGED_RESULT };
      }
      if (isWrite) {
        seenWriteIds.add(call.id);
        seenWriteKeys.add(writeKey);
        writeRan = true;
      }
      return executeTool(tools, call.name, real.args, ctx);
    };

    // Lookups asked for together run together. A write, or a tool that picks
    // from what the lookups returned, waits for them first.
    const running: ReturnType<typeof runCall>[] = [];
    for (const call of normalized) {
      const isRead = tools.find((t) => t.name === call.name)?.tier !== "write";
      if (!isRead || call.name.startsWith("show_")) await Promise.all(running);
      const started = runCall(call);
      running.push(started);
      if (!isRead) await started;
    }
    const results = await Promise.all(running);

    for (const [index, call] of normalized.entries()) {
      const result = results[index];
      if (result.ok) vault.learnFields(result.data);
      logToolCall(toolCalls, call.name, call.args, result.ok);
      if (
        result.ok &&
        call.name === "remember_preference" &&
        typeof (result.data as any)?.note === "string" &&
        notes.length < 3
      ) {
        notes.push((result.data as any).note);
      }
      turn.push({
        role: "tool",
        tool_call_id: call.id,
        content: vault.protectData(wrapToolResult(result)),
      });
    }
  }

  turn.push({ role: "assistant", content: REPLY_STEP_LIMIT });
  return finish(REPLY_STEP_LIMIT);
};
