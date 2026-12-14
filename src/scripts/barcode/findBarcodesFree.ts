/**
 * Find real barcodes for products whose `sku` is empty, using the FREE
 * UPCitemdb trial API (100 lookups/day), and optionally save them to `sku`.
 *
 * Only `sku` is written, and only where it is still empty. A barcode is
 * accepted only when ALL of these hold:
 *   - valid check digit
 *   - registered in the product's origin country (Korea = 880…), which
 *     filters out reseller codes (Amazon/Walmart sellers' 07…/09… UPCs)
 *   - the listing title matches our product name (and size, when both have one)
 *   - exactly one such barcode, and not already used by another product
 * Everything else goes to the report for manual review.
 *
 * Usage (from bongoboti-backend):
 *   npx ts-node src/scripts/barcode/findBarcodesFree.ts --limit 5   # dry run, 5 products
 *   npx ts-node src/scripts/barcode/findBarcodesFree.ts             # dry run, up to today's quota
 *   npx ts-node src/scripts/barcode/findBarcodesFree.ts --apply     # also WRITE matches
 * Run it once a day; lookups are cached in seo-audit/.barcode-cache/ so each
 * run continues with products not looked up yet, and --apply also saves
 * matches found on earlier days.
 */
import fs from "fs";
import path from "path";
import axios from "axios";
import mongoose from "mongoose";
import { DB } from "../../Config";

const UA = "BongobotiCatalogBarcodeCheck/1.0";
const OUT = path.resolve(__dirname, "../../../seo-audit");
const CACHE = path.join(OUT, ".barcode-cache");
const CACHE_FILE = path.join(CACHE, "upcitemdb.json");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ───────── barcode + text helpers ───────── */

export const validBarcode = (code: string) => {
  if (!/^\d+$/.test(code) || ![8, 12, 13].includes(code.length)) return false;
  const d = code.split("").map(Number);
  const check = d.pop()!;
  const sum = d
    .reverse()
    .reduce((s, v, i) => s + v * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
};

const norm = (s?: string) =>
  (s ?? "")
    .toLowerCase()
    .replace(/[‘’'`]/g, "")
    .replace(/[^a-z0-9.%+]+/g, " ")
    .trim();

const STOP = new Set(
  "the and for with of in a an by ml g gm pcs pack set new".split(" "),
);

const sizeOf = (s: string) => {
  const m = /(\d+(?:\.\d+)?)\s?(ml|g|gm|gram|grams|pcs|sheets|ea|pads)\b/i.exec(s);
  if (!m) return null;
  const unit = m[2].toLowerCase().replace(/^(gm|gram|grams)$/, "g");
  return `${Number(m[1])}${unit}`;
};

const tokens = (s: string, brand: string) => {
  const b = new Set(norm(brand).split(" "));
  return new Set(
    norm(s)
      .replace(/(\d+(?:\.\d+)?)\s?(ml|g|gm)\b/g, " ")
      .split(" ")
      .filter((w) => w && !STOP.has(w) && !b.has(w)),
  );
};

/** Share of OUR product's name words found in the candidate (and vice versa). */
const similarity = (a: Set<string>, b: Set<string>) => {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  a.forEach((w) => b.has(w) && inter++);
  return Math.min(inter / a.size, inter / b.size);
};

/* ───────── UPCitemdb free tier ───────── */
// Free trial: no key, 100 lookups/day, ~6/minute. Results are cached per
// product so each daily run continues where the last one stopped.

type Cand = { code: string; name: string; src: string };

/** GS1 country prefixes — the real barcode is registered by the maker. */
const ORIGIN_PREFIX: Record<string, string[]> = {
  korea: ["880"],
  japan: ["45", "49"],
  india: ["890"],
  usa: ["0", "1"],
  canada: ["0", "1", "754", "755"],
  china: ["69"],
  france: ["30", "31", "32", "33", "34", "35", "36", "37"],
  uk: ["50"],
  thailand: ["885"],
  poland: ["590"],
  bangladesh: ["619"],
};

const ean13 = (code: string) => (code.length === 12 ? `0${code}` : code);

class DailyLimit extends Error {}

const lookup = async (query: string): Promise<Cand[]> => {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await axios.get("https://api.upcitemdb.com/prod/trial/search", {
        params: { s: query, match_mode: 0, type: "product" },
        headers: { "User-Agent": UA },
        timeout: 30000,
        validateStatus: () => true,
      });
      const d = res.data ?? {};
      // TOO_FAST is the per-minute burst limit (its headers also say
      // "remaining: 0", so they can't be trusted) — wait and retry.
      // Only EXCEED_LIMIT means today's 100 lookups are used up.
      if (d.code === "EXCEED_LIMIT") throw new DailyLimit();
      if (d.code === "TOO_FAST" || res.status === 429) {
        await sleep(60000);
        continue;
      }
      if (d.code === "EXCEED_LIMIT") throw new DailyLimit();
      if (d.code !== "OK") return [];
      return (d.items ?? []).map((i: any) => ({
        code: ean13(String(i.ean || i.upc || "")),
        name: String(i.title ?? ""),
        src: "upcitemdb",
      }));
    } catch (e) {
      if (e instanceof DailyLimit) throw e;
      await sleep(15000);
    }
  }
  return [];
};

/* ───────── main ───────── */

const argVal = (f: string) => {
  const i = process.argv.indexOf(f);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const csv = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

type Row = {
  _id: string;
  name: string;
  slug: string;
  brand: string;
  status: "match" | "review" | "none";
  code?: string;
  candName?: string;
  note?: string;
};

const evaluate = (p: any, cands: Cand[], usedCodes: Set<string>): Row => {
  const brand = String(p.brand ?? "").trim();
  const base = { _id: String(p._id), name: String(p.name), slug: p.slug, brand };
  const prefixes = ORIGIN_PREFIX[norm(p.origin)] ?? ORIGIN_PREFIX.korea;
  const ourTok = tokens(base.name, brand);
  const ourSize = sizeOf(base.name) ?? sizeOf(String(p.size ?? ""));
  const brandWords = norm(brand).split(" ").filter((w) => w.length > 1);

  const good = cands
    .filter((c) => validBarcode(c.code))
    .filter((c) => brandWords.every((w) => norm(c.name).includes(w)))
    .map((c) => {
      const cSize = sizeOf(c.name);
      const sizeOk = !ourSize || !cSize || ourSize === cSize;
      // Listing titles are long ("… for Brightening, Korean"), so
      // measure how much of OUR name the title covers.
      const t = tokens(c.name, brand);
      let inter = 0;
      ourTok.forEach((w) => t.has(w) && inter++);
      const cover = ourTok.size ? inter / ourTok.size : 0;
      return { c, cSize, sizeOk, cover, origin: prefixes.some((x) => c.code.startsWith(x)) };
    })
    .filter((x) => x.sizeOk && x.cover >= 0.7);

  const origin = good.filter((x) => x.origin);
  const codes = [...new Set(origin.map((x) => x.c.code))];
  if (!good.length) return { ...base, status: "none" };
  if (!codes.length)
    return {
      ...base,
      status: "review",
      code: good[0].c.code,
      candName: good[0].c.name,
      note: "only reseller/foreign barcodes found",
    };
  const best = origin.sort((a, b) => b.cover - a.cover)[0];
  if (codes.length > 1)
    return { ...base, status: "review", code: codes.join(" / "), candName: best.c.name, note: `${codes.length} different barcodes` };
  if (usedCodes.has(best.c.code))
    return { ...base, status: "review", code: best.c.code, candName: best.c.name, note: "barcode already used by another product" };
  if (best.cover < 0.85 && !(ourSize && best.cSize))
    return { ...base, status: "review", code: best.c.code, candName: best.c.name, note: "weak name match, size not confirmed" };
  return { ...base, status: "match", code: best.c.code, candName: best.c.name };
};

const main = async () => {
  const apply = process.argv.includes("--apply");
  const limit = Number(argVal("--limit") ?? 100);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  fs.mkdirSync(CACHE, { recursive: true });
  const cache: Record<string, Cand[]> = fs.existsSync(CACHE_FILE)
    ? JSON.parse(fs.readFileSync(CACHE_FILE, "utf8"))
    : {};
  const saveCache = () => fs.writeFileSync(CACHE_FILE, JSON.stringify(cache));

  mongoose.set("strictQuery", true);
  await mongoose.connect(DB);
  const col = mongoose.connection.db.collection("products");
  try {
    const all = await col
      .find({})
      .project({ name: 1, slug: 1, brand: 1, size: 1, sku: 1, origin: 1, totalSold: 1 })
      .toArray();
    const usedCodes = new Set(all.map((p) => String(p.sku ?? "").trim()).filter(Boolean));
    // Best sellers first, so the most important products get barcodes first.
    const missing = all
      .filter((p) => !String(p.sku ?? "").trim())
      .sort((a, b) => (b.totalSold ?? 0) - (a.totalSold ?? 0));
    const todo = missing.filter((p) => !(String(p._id) in cache)).slice(0, limit);
    console.log(
      `Without SKU: ${missing.length} | already looked up: ${missing.length - missing.filter((p) => !(String(p._id) in cache)).length} | looking up now: ${todo.length}`,
    );

    let i = 0;
    for (const p of todo) {
      i++;
      const q = norm(`${p.brand} ${String(p.name).replace(new RegExp(`^${norm(p.brand)}\\s*`, "i"), "")}`)
        .split(" ")
        .slice(0, 12)
        .join(" ");
      try {
        cache[String(p._id)] = await lookup(q);
      } catch (e) {
        if (e instanceof DailyLimit) {
          console.log(`\nDaily free limit reached after ${i - 1} lookups — run again tomorrow.`);
          break;
        }
        throw e;
      }
      saveCache();
      process.stdout.write(`\r  looked up ${i}/${todo.length}`);
      await sleep(20000); // free tier burst limit
    }
    console.log();

    // Evaluate every product looked up so far (today and earlier days).
    const rows = missing.filter((p) => String(p._id) in cache).map((p) => evaluate(p, cache[String(p._id)], usedCodes));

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
    rows.slice(0, 40).forEach((r) =>
      console.log(`  ${r.status === "match" ? "✔" : r.status === "review" ? "?" : "✘"} ${r.name}${r.code ? `\n      ${r.code}  ↳ ${r.candName}${r.note ? `  (${r.note})` : ""}` : ""}`),
    );

    const file = path.join(OUT, `barcode-report-${stamp}.csv`);
    const order = { match: 0, review: 1, none: 2 };
    fs.writeFileSync(
      file,
      "﻿" +
        [
          ["Status", "Product", "Slug", "Brand", "Barcode", "Matched listing", "Note"],
          ...rows.sort((a, b) => order[a.status] - order[b.status]).map((r) => [r.status, r.name, r.slug, r.brand, r.code, r.candName, r.note]),
        ]
          .map((l) => l.map(csv).join(","))
          .join("\n"),
    );
    console.log(`Report: ${file}`);

    if (!apply) {
      console.log("DRY RUN — nothing written. Add --apply to save the ✔ matches.");
      return;
    }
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
