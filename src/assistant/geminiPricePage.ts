/**
 * Reads the Markdown edition of Google's price page. The page is outside
 * content: only model names, dollar amounts and dates are taken from it.
 */

/** A price and the moment it starts, for prices Google announced to change. */
export interface PriceStep {
  usd: number;
  from: number;
}

export interface ModelPrice {
  id: string;
  /** Google also serves it on the free tier, within that tier's limits. */
  free: boolean;
  /** US dollars per 1 million text tokens on the standard paid tier. */
  input: PriceStep[];
  cached: PriceStep[];
  output: PriceStep[];
}

const MODEL = "gemini-[a-z0-9.-]{1,80}";

const cellsOf = (row: string) =>
  [...row.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map((match) => match[1].trim());

/**
 * "$0.75 through December 31, 2026." and "$1.50 starting January 1, 2027." on
 * their own lines, or a single price. Of several undated prices the first one
 * counts: text input, and prompts up to 200,000 tokens.
 */
const stepsOf = (cell: string): PriceStep[] => {
  const steps: PriceStep[] = [];
  for (const line of cell.split("\n")) {
    const amount = /\$(\d+(?:\.\d+)?)/.exec(line);
    if (!amount || /per hour|storage/i.test(line)) continue;
    const starts = /starting ([A-Z][a-z]+ \d{1,2}, \d{4})/.exec(line);
    const from = starts ? Date.parse(`${starts[1]} UTC`) : 0;
    if (Number.isNaN(from) || steps.some((step) => step.from === from)) continue;
    steps.push({ usd: Number(amount[1]), from });
  }
  return steps.sort((a, b) => a.from - b.from);
};

export const readPricePage = (markdown: string): ModelPrice[] => {
  const found = new Map<string, ModelPrice>();
  for (const section of markdown.split(/^## /m).slice(1)) {
    // The line under the heading names the models: *[`gemini-…`](…) and [`…`](…)*
    const named = /^\*\[`[\s\S]*?\)\*/m.exec(section)?.[0] ?? "";
    const ids = [...named.matchAll(new RegExp(`\\[\`(${MODEL})\`\\]`, "g"))].map((match) => match[1]);
    // The first table is the standard tier; batch and priority prices follow.
    const table = /<table>[\s\S]*?<\/table>/.exec(section)?.[0] ?? "";
    const rows = table.split("<tr>").map(cellsOf);
    if (!ids.length || !rows.some((row) => /^free tier/i.test(row[1] ?? "") && /^paid tier.*1M tokens/i.test(row[2] ?? ""))) continue;
    const row = (name: RegExp) => rows.find((cells) => cells.length >= 3 && name.test(cells[0]));
    const input = row(/^input price/i);
    const output = row(/^output price/i);
    if (!input || !output) continue;
    const price = { input: stepsOf(input[2]), output: stepsOf(output[2]), cached: stepsOf(row(/^context caching price/i)?.[2] ?? "") };
    if (!price.input.length || !price.output.length) continue;
    const free = [input, output].every((cells) => /^free of charge/i.test(cells[1]));
    for (const id of ids) if (!found.has(id)) found.set(id, { id, free, ...price });
  }
  return [...found.values()];
};

/** An old model name that Google answers with another model, at that model's rates. */
export interface ModelAlias {
  from: string;
  to: string;
  /** When the routing starts; 0 when it already has. */
  since: number;
}

/**
 * From the release notes: "Effective December 1, 2026, API requests to
 * `gemini-2.5-flash` automatically route to [`gemini-3.5-flash-lite`](…)".
 */
export const readAliases = (markdown: string): ModelAlias[] => {
  const found = new Map<string, ModelAlias>();
  const text = markdown.replace(/\s+/g, " ");
  const routed = new RegExp(
    `(?:Effective ([A-Z][a-z]+ \\d{1,2}, \\d{4}),[^\`]{0,80})?\`(${MODEL})\`[^\`]{0,60}?automatically routed? to \\[?\`(${MODEL})\``,
    "g",
  );
  for (const [, date, from, to] of text.matchAll(routed)) {
    const since = date ? Date.parse(`${date} UTC`) : 0;
    // Newest notes come first.
    if (!found.has(from) && !Number.isNaN(since)) found.set(from, { from, to, since });
  }
  return [...found.values()];
};
