/**
 * Find real barcodes for products whose `sku` is empty using Firecrawl web
 * search ("<product> EAN barcode"), and optionally save them to `sku`.
 *
 * Needs FIRECRAWL_API_KEY in .env. Each product costs one search (~2 credits).
 *
 * A barcode is saved only when ALL hold:
 *   - valid EAN-13/UPC check digit
 *   - found in search results whose title/snippet match OUR product
 *     (≥ 70% of the name words, same size when both mention one)
 *   - registered in the product's origin country (Korea = 880…) — drops
 *     reseller codes like 0765…/0787… that Amazon/Walmart sellers use
 *   - confirmed by ≥ 2 different websites, OR by 1 website when it starts
 *     with this brand's company prefix already known from existing SKUs
 *   - clearly ahead of any other candidate, and not already another product's SKU
 * Anything less certain goes to the report as "review", never to the DB.
 * Existing SKUs are never touched.
 *
 * Usage (from bongoboti-backend):
 *   npx ts-node src/scripts/barcode/findBarcodesFirecrawl.ts --limit 20        # dry run
 *   npx ts-node src/scripts/barcode/findBarcodesFirecrawl.ts                   # dry run, all
 *   npx ts-node src/scripts/barcode/findBarcodesFirecrawl.ts --apply           # WRITE
 * Search results are cached in seo-audit/.barcode-cache/firecrawl.json, so a
 * dry run followed by --apply does not search (or spend credits) twice.
 */
import fs from "fs";
import path from "path";
import axios from "axios";
import mongoose from "mongoose";
import { DB } from "../../Config";

const KEY = process.env.FIRECRAWL_API_KEY ?? "";
const OUT = path.resolve(__dirname, "../../../seo-audit");
const CACHE_DIR = path.join(OUT, ".barcode-cache");
const CACHE_FILE = path.join(CACHE_DIR, "firecrawl.json");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Hit = { url: string; title: string; description: string };

/* ───────── helpers ───────── */

const validBarcode = (code: string) => {
  if (!/^\d+$/.test(code) || ![8, 12, 13].includes(code.length)) return false;
  const d = code.split("").map(Number);
  const check = d.pop()!;
  const sum = d.reverse().reduce((s, v, i) => s + v * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
};
const to13 = (c: string) => (c.length === 12 ? `0${c}` : c);

const norm = (s?: unknown) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[‘’'`]/g, "")
    .replace(/[^a-z0-9.%+]+/g, " ")
    .trim();

const STOP = new Set("the and for with of in a an by ml g gm pcs pack set new original".split(" "));
const sizeOf = (s: string) => {
  const m = /(\d+(?:\.\d+)?)\s?(ml|g|gm|gram|grams)\b/i.exec(s);
  return m ? `${Number(m[1])}${m[2].toLowerCase().startsWith("m") ? "ml" : "g"}` : null;
};
const tokens = (s: string, brand: string) => {
  const b = new Set(norm(brand).split(" "));
  return new Set(
    norm(s)
      .replace(/(\d+(?:\.\d+)?)\s?(ml|g|gm)\b/g, " ")
      .split(" ")
      .filter((w) => w.length > 1 && !STOP.has(w) && !b.has(w)),
  );
};

const ORIGIN_PREFIX: Record<string, string[]> = {
  korea: ["880"],
  japan: ["45", "49"],
  india: ["890"],
  usa: ["00", "01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12", "13"],
  canada: ["00", "01", "02", "03", "04", "05", "06", "07", "08", "09", "754", "755"],
  china: ["69"],
  france: ["30", "31", "32", "33", "34", "35", "36", "37"],
  uk: ["50"],
  thailand: ["885"],
  poland: ["590"],
  bangladesh: ["619"],
};

const domainOf = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return u;
  }
};

/* ───────── Firecrawl ───────── */

class OutOfCredits extends Error {}

const search = async (query: string): Promise<Hit[]> => {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await axios.post(
      "https://api.firecrawl.dev/v1/search",
      { query, limit: 8 },
      {
        headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
        timeout: 60000,
        validateStatus: () => true,
      },
    );
    if (res.status === 402) throw new OutOfCredits();
    if (res.status === 429 || res.status >= 500) {
      await sleep(10000 * (attempt + 1));
      continue;
    }
    if (res.status === 401) throw new Error("FIRECRAWL_API_KEY is invalid (401).");
    if (res.status === 403 && /credit/i.test(JSON.stringify(res.data ?? ""))) throw new OutOfCredits();
    // Never cache a failed request as "no results" — stop so it is retried next run.
    if (res.status !== 200 || res.data?.success === false)
      throw new Error(`Firecrawl error ${res.status}: ${JSON.stringify(res.data ?? "").slice(0, 200)}`);
    const d = res.data?.data;
    const list: any[] = Array.isArray(d) ? d : (d?.web ?? []);
    return list.map((x) => ({
      url: String(x.url ?? ""),
      title: String(x.title ?? x.metadata?.title ?? ""),
      description: String(x.description ?? x.metadata?.description ?? ""),
    }));
  }
  return [];
};

/* ───────── evaluation ───────── */

type Row = {
  _id: string;
  name: string;
  slug: string;
  brand: string;
  status: "match" | "review" | "none";
  code?: string;
  sites?: string;
  note?: string;
};

const evaluate = (
  p: any,
  hits: Hit[],
  brandPrefixes: Set<string>,
  usedCodes: Set<string>,
  opts: { relaxed: boolean; hasSibling: boolean; allowSingle?: boolean } = { relaxed: false, hasSibling: true },
): Row => {
  const brand = String(p.brand ?? "").trim();
  const base = { _id: String(p._id), name: String(p.name), slug: p.slug, brand };
  const ourTok = tokens(base.name, brand);
  const ourSize = sizeOf(base.name) ?? sizeOf(String(p.size ?? ""));
  const origin = ORIGIN_PREFIX[norm(p.origin)] ?? ORIGIN_PREFIX.korea;

  // code -> set of domains that mention it next to a matching product name
  const votes = new Map<string, Set<string>>();
  // codes seen on a page that states OUR size (guards against size variants)
  const sizeSeen = new Set<string>();
  for (const h of hits) {
    const text = `${h.title} ${h.description}`;
    const t = tokens(text, brand);
    let inter = 0;
    ourTok.forEach((w) => t.has(w) && inter++);
    const cover = ourTok.size ? inter / ourTok.size : 0;
    const hSize = sizeOf(text);
    if (cover < 0.7 || (ourSize && hSize && ourSize !== hSize)) continue;
    const codes = new Set(
      (text.match(/(?<!\d)\d{12,13}(?!\d)/g) ?? []).map(to13).filter(validBarcode),
    );
    // a page listing many barcodes (catalogue/PDF) can't tell us which is ours
    if (codes.size > 2) continue;
    codes.forEach((c) => {
      votes.set(c, (votes.get(c) ?? new Set()).add(domainOf(h.url)));
      if (ourSize && hSize === ourSize) sizeSeen.add(c);
    });
  }

  const ranked = [...votes.entries()]
    .filter(([c]) => origin.some((x) => c.startsWith(x)))
    .map(([c, d]) => ({ code: c, sites: [...d], known: brandPrefixes.has(c.slice(0, 7)) }))
    .sort((a, b) => b.sites.length - a.sites.length || Number(b.known) - Number(a.known));

  if (!votes.size) return { ...base, status: "none" };
  if (!ranked.length) {
    const [c, d] = [...votes.entries()][0];
    return { ...base, status: "review", code: c, sites: [...d].join(" "), note: "only reseller/foreign barcodes found" };
  }
  const [top, second] = ranked;
  const sites = top.sites.join(" ");
  // Relaxed mode (--relaxed) promotes some "review" cases with strong evidence.
  // Never in any mode: a barcode that contradicts the brand's known company
  // prefix, or one already used by another product.
  const brandKnown = brandPrefixes.size > 0;
  const prefixOk = !brandKnown || top.known;
  const relaxedMatch = (note: string) => ({ ...base, status: "match" as const, code: top.code, sites, note: `relaxed: ${note}` });

  if (second && second.sites.length >= top.sites.length / 2) {
    // Clear leader: confirmed by 2+ sites, at least twice any rival, right
    // prefix, right size — or the only candidate with the brand's prefix.
    const onlyKnown = top.known && !ranked.slice(1).some((r) => r.known);
    const sizeOk = !ourSize || sizeSeen.has(top.code);
    if (
      opts.relaxed && !usedCodes.has(top.code) && sizeOk && prefixOk &&
      ((top.sites.length >= 2 && top.sites.length >= 2 * second.sites.length) || onlyKnown)
    )
      return relaxedMatch(onlyKnown ? "only candidate with the brand's prefix" : "clear leader among candidates");
    return { ...base, status: "review", code: ranked.map((r) => r.code).join(" / "), sites, note: "different barcodes found" };
  }
  if (usedCodes.has(top.code))
    return { ...base, status: "review", code: top.code, sites, note: "barcode already used by another product" };
  if (ourSize && !sizeSeen.has(top.code)) {
    // Size not stated on any site: OK only if 2+ sites agree, the prefix fits
    // and we don't sell another size of this product (sibling-size risk).
    if (opts.relaxed && top.sites.length >= 2 && prefixOk && !opts.hasSibling)
      return relaxedMatch("2+ sites, no other size listed in shop");
    return { ...base, status: "review", code: top.code, sites, note: `no site confirms the ${ourSize} size` };
  }
  if (top.sites.length >= 2 || top.known) return { ...base, status: "match", code: top.code, sites };
  // One site only, size confirmed: OK when the brand has no known barcode yet
  // (nothing contradicts it).
  // Weaker evidence: only with --allow-single.
  if (opts.relaxed && opts.allowSingle && !brandKnown) return relaxedMatch("1 site, size confirmed, brand has no SKUs yet");
  return {
    ...base,
    status: "review",
    code: top.code,
    sites,
    note: brandKnown ? "only 1 website, doesn't match brand's known prefix" : "only 1 website, brand prefix unknown",
  };
};

/* ───────── main ───────── */

const argVal = (f: string) => {
  const i = process.argv.indexOf(f);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const csv = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

const main = async () => {
  const apply = process.argv.includes("--apply");
  const relaxed = process.argv.includes("--relaxed");
  const limit = Number(argVal("--limit") ?? Infinity);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const cache: Record<string, Hit[]> = fs.existsSync(CACHE_FILE) ? JSON.parse(fs.readFileSync(CACHE_FILE, "utf8")) : {};

  mongoose.set("strictQuery", true);
  await mongoose.connect(DB);
  const col = mongoose.connection.db.collection("products");
  try {
    const all = await col
      .find({})
      .project({ name: 1, slug: 1, brand: 1, size: 1, sku: 1, origin: 1, totalSold: 1 })
      .toArray();
    const usedCodes = new Set(all.map((p) => String(p.sku ?? "").trim()).filter(Boolean));
    const brandPrefixes = new Map<string, Set<string>>();
    for (const p of all) {
      const s = String(p.sku ?? "").trim();
      if (!/^\d{13}$/.test(s)) continue;
      const b = norm(p.brand);
      brandPrefixes.set(b, (brandPrefixes.get(b) ?? new Set()).add(s.slice(0, 7)));
    }
    // Products we sell in more than one size (same brand + name words).
    const famKey = (p: any) => `${norm(p.brand)}|${[...tokens(String(p.name), String(p.brand ?? ""))].sort().join(" ")}`;
    const famCount = new Map<string, number>();
    all.forEach((p) => famCount.set(famKey(p), (famCount.get(famKey(p)) ?? 0) + 1));

    const missing = all
      .filter((p) => !String(p.sku ?? "").trim())
      .sort((a, b) => (b.totalSold ?? 0) - (a.totalSold ?? 0));
    const todo = missing.filter((p) => !(String(p._id) in cache)).slice(0, limit);

    if (todo.length && !KEY) {
      console.error("FIRECRAWL_API_KEY is not set in .env — add it, then run again.");
      process.exit(1);
    }
    console.log(`Without SKU: ${missing.length} | searched before: ${missing.length - missing.filter((p) => !(String(p._id) in cache)).length} | searching now: ${todo.length}`);

    // 2 searches at a time.
    let done = 0;
    let stop = false;
    const worker = async (queue: any[]) => {
      for (const p of queue) {
        if (stop) return;
        const name = String(p.name);
        const q = `${/^\s*$/.test(p.brand) || norm(name).includes(norm(p.brand)) ? "" : p.brand + " "}${name} EAN barcode`;
        try {
          cache[String(p._id)] = await search(q);
        } catch (e) {
          if (e instanceof OutOfCredits) {
            console.log("\nFirecrawl credits used up — stopping. Results so far are kept.");
            stop = true;
            return;
          }
          throw e;
        }
        done++;
        if (done % 10 === 0) fs.writeFileSync(CACHE_FILE, JSON.stringify(cache));
        process.stdout.write(`\r  searched ${done}/${todo.length}`);
      }
    };
    await Promise.all([worker(todo.filter((_, i) => i % 2 === 0)), worker(todo.filter((_, i) => i % 2 === 1))]);
    fs.writeFileSync(CACHE_FILE, JSON.stringify(cache));
    console.log();

    const rows: Row[] = missing
      .filter((p) => String(p._id) in cache)
      .map((p) =>
        evaluate(p, cache[String(p._id)], brandPrefixes.get(norm(p.brand)) ?? new Set(), usedCodes, {
          relaxed,
          allowSingle: process.argv.includes("--allow-single"),
          hasSibling: (famCount.get(famKey(p)) ?? 0) > 1,
        }),
      );

    // One barcode matched to 2+ of our products → not safe.
    const byCode = new Map<string, Row[]>();
    rows.filter((r) => r.status === "match").forEach((r) => byCode.set(r.code!, [...(byCode.get(r.code!) ?? []), r]));
    byCode.forEach((rs) => rs.length > 1 && rs.forEach((r) => ((r.status = "review"), (r.note = `same barcode matched ${rs.length} products`))));

    const matches = rows.filter((r) => r.status === "match");
    console.log("Result:", {
      match: matches.length,
      review: rows.filter((r) => r.status === "review").length,
      none: rows.filter((r) => r.status === "none").length,
    });
    rows.slice(0, 30).forEach((r) =>
      console.log(`  ${r.status === "match" ? "✔" : r.status === "review" ? "?" : "✘"} ${r.name}${r.code ? `\n      ${r.code}  [${r.sites}]${r.note ? `  (${r.note})` : ""}` : ""}`),
    );

    const order = { match: 0, review: 1, none: 2 };
    const file = path.join(OUT, `barcode-firecrawl-report-${stamp}.csv`);
    fs.writeFileSync(
      file,
      "﻿" +
        [["Status", "Product", "Slug", "Brand", "Barcode", "Confirmed by", "Note"],
          ...rows.sort((a, b) => order[a.status] - order[b.status]).map((r) => [r.status, r.name, r.slug, r.brand, r.code, r.sites, r.note])]
          .map((l) => l.map(csv).join(","))
          .join("\n"),
    );
    console.log(`Report: ${file}`);

    if (!apply) return console.log("DRY RUN — nothing written. Add --apply to save the ✔ matches.");
    if (!matches.length) return console.log("No matches to save.");
    const log = path.join(OUT, `barcode-applied-${stamp}.json`);
    fs.writeFileSync(log, JSON.stringify(matches.map((r) => ({ _id: r._id, name: r.name, sku: r.code })), null, 2));
    const res = await col.bulkWrite(
      matches.map((r) => ({
        updateOne: {
          filter: { _id: new mongoose.Types.ObjectId(r._id), $or: [{ sku: { $exists: false } }, { sku: null }, { sku: "" }] },
          update: { $set: { sku: r.code, updatedAt: new Date() } },
        },
      })),
    );
    console.log(`APPLIED — sku set on ${res.modifiedCount} products. Log: ${log}`);
  } finally {
    await mongoose.disconnect();
  }
};

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
