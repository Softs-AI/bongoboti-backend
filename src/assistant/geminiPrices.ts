import axios from "axios";
import AssistantPriceList from "../AdminModels/AssistantPriceListModel";
import { ModelAlias, ModelPrice, PriceStep, readAliases, readPricePage } from "./geminiPricePage";

/**
 * Prices and the free tier, synced from Google's own documentation: no API
 * returns them. The last good copy is kept in the database, so a restart or a
 * page that cannot be read leaves the known prices in place.
 */
const DOCS = "https://ai.google.dev/gemini-api/docs";
const SYNC_EVERY_MS = 12 * 60 * 60 * 1000;
/** After a failed sync the page is left alone for a while. */
const RETRY_AFTER_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 10_000;
/** Fewer models than this means the page changed its layout. */
const FEWEST_MODELS = 5;

export interface GeminiPrice {
  input: number;
  cached: number;
  output: number;
  free: boolean;
}

let models = new Map<string, ModelPrice>();
let aliases = new Map<string, ModelAlias>();
let syncedAt = 0;
let failedAt = 0;
let loading: Promise<void> | null = null;
let syncing: Promise<void> | null = null;

const use = (list: { models: ModelPrice[]; aliases: ModelAlias[]; syncedAt: Date }) => {
  models = new Map(list.models.map((model) => [model.id, model]));
  aliases = new Map(list.aliases.map((alias) => [alias.from, alias]));
  syncedAt = new Date(list.syncedAt).getTime();
};

const fetchPage = async (name: string) => {
  const { data } = await axios.get(`${DOCS}/${name}.md.txt`, { timeout: TIMEOUT_MS, responseType: "text", maxContentLength: 5_000_000 });
  return String(data);
};

const sync = async () => {
  try {
    const [prices, notes] = await Promise.all([fetchPage("pricing"), fetchPage("changelog").catch(() => null)]);
    const read = readPricePage(prices);
    if (read.length < FEWEST_MODELS) throw new Error("layout changed");
    const list = {
      models: read,
      aliases: notes ? readAliases(notes) : [...aliases.values()],
      syncedAt: new Date(),
    };
    use(list);
    failedAt = 0;
    await AssistantPriceList.updateOne({ provider: "gemini" }, { $set: list }, { upsert: true });
  } catch (error: any) {
    failedAt = Date.now();
    console.error(`assistant: price sync failed (${error?.response?.status ?? error?.code ?? error?.message ?? "Error"})`);
  }
};

const startSync = () => {
  syncing ??= sync().finally(() => {
    syncing = null;
  });
  return syncing;
};

const loadSaved = () => {
  loading ??= AssistantPriceList.findOne({ provider: "gemini" })
    .lean()
    .then((saved) => {
      if (saved && !syncedAt) use(saved);
    })
    .catch(() => {
      loading = null;
    });
  return loading;
};

/** Has prices ready. Waits for Google only when there are none yet, or when asked to. */
export const readyPrices = async (now = false) => {
  await loadSaved();
  const due = Date.now() - syncedAt > SYNC_EVERY_MS && Date.now() - failedAt > RETRY_AFTER_MS;
  if (!now && !due) return;
  const running = startSync();
  if (now || !syncedAt) await running;
};

export const priceStatus = () => ({ syncedAt: syncedAt ? new Date(syncedAt) : null, failed: failedAt > 0 });

const at = (steps: PriceStep[], time: number) => steps.filter(({ from }) => from <= time).pop()?.usd;

/** The model Google really answers with, when it routes this one elsewhere. */
export const routedTo = (model: string, time = Date.now()) => {
  const alias = aliases.get(model);
  return alias && alias.since <= time ? alias.to : undefined;
};

export const priceOf = (model: string, time = Date.now()): GeminiPrice | undefined => {
  const known = models.get(routedTo(model, time) ?? model);
  const input = known && at(known.input, time);
  const output = known && at(known.output, time);
  if (!known || input === undefined || output === undefined) return undefined;
  return { input, output, cached: at(known.cached, time) ?? input, free: known.free };
};

export const costOf = (
  model: string,
  used: { inputTokens: number; cachedTokens: number; outputTokens: number },
): number | undefined => {
  const rate = priceOf(model);
  if (!rate) return undefined;
  const fresh = used.inputTokens - used.cachedTokens;
  return (fresh * rate.input + used.cachedTokens * rate.cached + used.outputTokens * rate.output) / 1_000_000;
};
