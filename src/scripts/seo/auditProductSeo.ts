/**
 * Product SEO health audit (read-only).
 *
 * Same checks, issue codes and scoring as the original audit in
 * seo-audit/seo-audit.json, so results are directly comparable:
 *   score = 100 − 15 × critical − 6 × warning − 2 × notice   (min 0)
 *
 * Usage (from bongoboti-backend):
 *   npx ts-node src/scripts/seo/auditProductSeo.ts
 *   npx ts-node src/scripts/seo/auditProductSeo.ts --compare seo-audit/seo-audit.json
 *
 * Writes seo-audit/<name>.json, .csv and -report.html (+ .pdf when Chrome is
 * installed). --compare adds a "since the last audit" section.
 */
import fs from "fs";
import path from "path";
import { execFileSync } from "child_process";
import mongoose from "mongoose";
import { DB } from "../../Config";

type Severity = "critical" | "warning" | "notice";
type FieldName = "Brief" | "SKU" | "Meta title" | "Meta description" | "Keywords" | "Main image alt";
type Issue = { field: FieldName; severity: Severity; code: string; label: string };
type Result = {
  _id: string;
  name: string;
  slug: string;
  brand: string;
  category: string;
  inStock: boolean;
  totalSold: number;
  score: number;
  issues: Issue[];
};

const FIELDS: FieldName[] = ["Brief", "SKU", "Meta title", "Meta description", "Keywords", "Main image alt"];
const PENALTY: Record<Severity, number> = { critical: 15, warning: 6, notice: 2 };

/** Short group label per issue code, for the summary table. */
const CODE_LABEL: Record<string, [FieldName, Severity, string]> = {
  brief_missing: ["Brief", "critical", "Brief missing"],
  brief_duplicate: ["Brief", "warning", "Same brief used on 2+ products"],
  description_thin: ["Brief", "warning", "Full product description thin/missing (<300 chars)"],
  brief_short: ["Brief", "warning", "Brief too short (<100 chars)"],
  brief_is_name: ["Brief", "warning", "Brief is just the product name"],
  brief_banglish: ["Brief", "notice", "Brief written in Banglish"],
  brief_long: ["Brief", "notice", "Brief very long (>700 chars)"],
  sku_missing: ["SKU", "critical", "SKU missing"],
  sku_duplicate: ["SKU", "critical", "Same SKU on 2+ products"],
  sku_whitespace: ["SKU", "notice", "SKU has leading/trailing spaces"],
  title_missing: ["Meta title", "critical", "Meta title missing"],
  title_long: ["Meta title", "warning", "Meta title too long (>60 chars)"],
  title_short: ["Meta title", "warning", "Meta title too short (<30 chars)"],
  title_duplicate: ["Meta title", "warning", "Same meta title on 2+ products"],
  title_is_name: ["Meta title", "notice", "Meta title is just the product name"],
  md_missing: ["Meta description", "critical", "Meta description missing"],
  md_long: ["Meta description", "warning", "Meta description too long (>160 chars)"],
  md_short: ["Meta description", "warning", "Meta description too short (<70 chars)"],
  md_is_title: ["Meta description", "warning", "Meta description same as meta title"],
  md_duplicate: ["Meta description", "warning", "Same meta description on 2+ products"],
  kw_missing: ["Keywords", "critical", "Keywords missing"],
  kw_few: ["Keywords", "warning", "Fewer than 3 keyword phrases"],
  kw_sentence: ["Keywords", "warning", "Keywords contain a pasted sentence"],
  kw_many: ["Keywords", "notice", "More than 15 keyword phrases (stuffing)"],
  kw_mixed_sep: ["Keywords", "notice", "Keywords mix commas and line breaks"],
  kw_repeat: ["Keywords", "notice", "Same keyword repeated"],
  alt_missing: ["Main image alt", "critical", "Main image alt text missing"],
  alt_filename: ["Main image alt", "warning", "Alt text is a filename/slug"],
  alt_no_brand: ["Main image alt", "notice", "Alt text doesn't mention the brand/product"],
  alt_long: ["Main image alt", "notice", "Alt text too long (>125 chars)"],
};

/* ───────── text helpers ───────── */

const clean = (s?: unknown) =>
  String(s ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/[​-‍﻿]/g, "")
    .replace(/\s+/g, " ")
    .trim();
const norm = (s?: unknown) => clean(s).toLowerCase().replace(/[‘’`]/g, "'");

const STRONG_BANGLISH = new Set(
  "korun theke kore korte jonno hoy hoye ebong diye rakhe rakhte kora holo ekta dekhate".split(" "),
);
const WEAK_BANGLISH = new Set(
  "korben korbe koren koro hobe apnar apni amader ache nai korar khub valo bhalo shob sob ekti eta etar kintu jeno kom beshi kaj deya dey".split(" "),
);
const isBanglish = (s: string) => {
  const words = norm(s).split(/[^a-z]+/);
  const weak = new Set(words.filter((w) => WEAK_BANGLISH.has(w)));
  return words.some((w) => STRONG_BANGLISH.has(w)) || weak.size >= 2;
};
const looksLikeFilename = (s: string) =>
  /\.(jpe?g|png|webp|gif)$/i.test(s) || /^[a-z0-9]+(-[a-z0-9]+){2,}$/i.test(s.trim());
const esc = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/* ───────── checks ───────── */

const audit = (p: any, dup: Record<string, Map<string, number>>): Issue[] => {
  const out: Issue[] = [];
  const add = (field: FieldName, severity: Severity, code: string, label: string) =>
    out.push({ field, severity, code, label });
  const name = norm(p.name);
  const brand = norm(p.brand);

  // Brief (details) + full description
  const b = clean(p.details);
  if (!b) add("Brief", "critical", "brief_missing", "Brief missing");
  else {
    if (b.length < 100) add("Brief", "warning", "brief_short", `Brief too short (${b.length} chars, aim 150-500)`);
    if (norm(b) === name) add("Brief", "warning", "brief_is_name", "Brief is just the product name");
    const n = dup.details.get(norm(b)) ?? 0;
    if (n > 1) add("Brief", "warning", "brief_duplicate", `Brief duplicated on ${n} products`);
    if (b.length > 700) add("Brief", "notice", "brief_long", `Brief very long (${b.length} chars)`);
    if (isBanglish(b)) add("Brief", "notice", "brief_banglish", "Brief written in Banglish (romanized Bangla)");
  }
  const desc = clean(p.productDescription);
  if (desc.length < 300)
    add("Brief", "warning", "description_thin", `Full product description is thin/missing (${desc.length} chars)`);

  // SKU
  const rawSku = String(p.sku ?? "");
  const sku = rawSku.trim();
  if (!sku) add("SKU", "critical", "sku_missing", "SKU missing");
  else {
    const n = dup.sku.get(sku) ?? 0;
    if (n > 1) add("SKU", "critical", "sku_duplicate", `SKU "${sku}" shared by ${n} products`);
    if (rawSku !== sku) add("SKU", "notice", "sku_whitespace", "SKU has leading/trailing spaces");
  }

  // Meta title
  const t = clean(p.metaTitle);
  if (!t) add("Meta title", "critical", "title_missing", "Meta title missing");
  else {
    if (t.length > 60) add("Meta title", "warning", "title_long", `Meta title too long (${t.length} chars, max ~60)`);
    if (t.length < 30) add("Meta title", "warning", "title_short", `Meta title too short (${t.length} chars, aim 30-60)`);
    const n = dup.metaTitle.get(norm(t)) ?? 0;
    if (n > 1) add("Meta title", "warning", "title_duplicate", `Meta title duplicated on ${n} products`);
    if (norm(t) === name)
      add("Meta title", "notice", "title_is_name", "Meta title is just the product name (no 'Bangladesh'/buy intent)");
  }

  // Meta description
  const d = clean(p.metaDescription);
  if (!d) add("Meta description", "critical", "md_missing", "Meta description missing");
  else {
    if (d.length > 160) add("Meta description", "warning", "md_long", `Meta description too long (${d.length} chars, max ~160)`);
    if (d.length < 70) add("Meta description", "warning", "md_short", `Meta description too short (${d.length} chars, aim 120-160)`);
    if (t && norm(d) === norm(t)) add("Meta description", "warning", "md_is_title", "Meta description is the same as the meta title");
    const n = dup.metaDescription.get(norm(d)) ?? 0;
    if (n > 1) add("Meta description", "warning", "md_duplicate", `Meta description duplicated on ${n} products`);
  }

  // Keywords
  const kRaw = String(p.keywords ?? "");
  const kws = kRaw.split(/[,\n]/).map((k) => k.trim()).filter(Boolean);
  if (!kws.length) add("Keywords", "critical", "kw_missing", "Keywords missing");
  else {
    if (kws.length < 3) add("Keywords", "warning", "kw_few", `Only ${kws.length} keyword phrase(s)`);
    if (kws.some((k) => {
        const words = k.split(/\s+/).length;
        // A real word ending a sentence ("…fast. Oil-free…"), not "Dr. Althea".
        return words > 10 || (words > 5 && /[a-z]{4,}[.!?]\s/i.test(k));
      }))
      add("Keywords", "warning", "kw_sentence", "Keywords contain a full sentence/description pasted in");
    if (kws.length > 15) add("Keywords", "notice", "kw_many", `${kws.length} keyword phrases (keyword stuffing)`);
    if (/\n/.test(kRaw.trim()) && kRaw.includes(",")) add("Keywords", "notice", "kw_mixed_sep", "Keywords mix commas and line breaks");
    if (new Set(kws.map((k) => k.toLowerCase())).size < kws.length) add("Keywords", "notice", "kw_repeat", "Same keyword repeated");
  }

  // Main image alt
  const a = clean(p.mainImageAlt);
  if (!a) add("Main image alt", "critical", "alt_missing", "Main image alt text missing");
  else {
    if (looksLikeFilename(a)) add("Main image alt", "warning", "alt_filename", "Alt text looks like a filename/slug");
    const firstWords = name.split(" ").slice(0, 2);
    if (brand && !norm(a).includes(brand) && !firstWords.every((w) => norm(a).includes(w)))
      add("Main image alt", "notice", "alt_no_brand", "Alt text doesn't mention the brand/product");
    if (a.length > 125) add("Main image alt", "notice", "alt_long", `Alt text too long (${a.length} chars, max ~125)`);
  }
  return out;
};

/* ───────── report ───────── */

const pct = (n: number, total: number) => (total ? (n / total) * 100 : 0);
const band = (p: number) => (p >= 90 ? "good" : p >= 75 ? "fair" : p >= 50 ? "poor" : "crit");
const sevBadge = (s: Severity) =>
  `<span class='b ${s === "critical" ? "crit" : s === "warning" ? "warn" : "note"}'>${s}</span>`;

const buildHtml = (rows: Result[], prev: Result[] | null, generated: Date) => {
  const N = rows.length;
  const avg = rows.reduce((s, r) => s + r.score, 0) / N;
  const scoreNoSku = (r: Result) =>
    Math.max(0, 100 - r.issues.filter((i) => i.field !== "SKU").reduce((s, i) => s + PENALTY[i.severity], 0));
  const avgNoSku = rows.reduce((s, r) => s + scoreNoSku(r), 0) / N;
  const bands = { good: 0, fair: 0, poor: 0, crit: 0 };
  rows.forEach((r) => bands[band(r.score)]++);
  const clean0 = rows.filter((r) => !r.issues.length).length;
  const cleanNoSku = rows.filter((r) => !r.issues.some((i) => i.field !== "SKU")).length;

  const codeCount = new Map<string, number>();
  rows.forEach((r) => new Set(r.issues.map((i) => i.code)).forEach((c) => codeCount.set(c, (codeCount.get(c) ?? 0) + 1)));
  const cnt = (c: string) => codeCount.get(c) ?? 0;

  // Health by field
  const fieldRows = FIELDS.map((f) => {
    const bad = rows.filter((r) => r.issues.some((i) => i.field === f && i.severity !== "notice"));
    const missing = rows.filter((r) => r.issues.some((i) => i.field === f && /_missing$/.test(i.code))).length;
    const healthy = pct(N - bad.length, N);
    return `<tr><td><b>${f}</b></td><td><div class='bar'><div class='fill ${band(healthy)}' style='width:${healthy.toFixed(1)}%'></div></div></td><td class='r'>${healthy.toFixed(1)}%</td><td class='r'>${missing}</td><td class='r'>${bad.length - missing}</td></tr>`;
  }).join("");

  // All issues
  const sevOrder: Record<Severity, number> = { critical: 0, warning: 1, notice: 2 };
  const issueRows = Object.entries(CODE_LABEL)
    .filter(([c]) => cnt(c) > 0)
    .sort((a, b) => FIELDS.indexOf(a[1][0]) - FIELDS.indexOf(b[1][0]) || sevOrder[a[1][1]] - sevOrder[b[1][1]] || cnt(b[0]) - cnt(a[0]))
    .map(([c, [f, s, l]]) => `<tr><td>${f}</td><td>${sevBadge(s)}</td><td>${esc(l)}</td><td class='r'>${cnt(c)}</td><td class='r'>${pct(cnt(c), N).toFixed(1)}%</td></tr>`)
    .join("\n");

  // Comparison
  let compare = "";
  if (prev) {
    const pN = prev.length;
    const pAvg = prev.reduce((s, r) => s + r.score, 0) / pN;
    const pAvgNoSku = prev.reduce((s, r) => s + scoreNoSku(r), 0) / pN;
    const pCount = new Map<string, number>();
    prev.forEach((r) => new Set(r.issues.map((i) => i.code)).forEach((c) => pCount.set(c, (pCount.get(c) ?? 0) + 1)));
    const pBands = { good: 0, fair: 0, poor: 0, crit: 0 };
    prev.forEach((r) => pBands[band(r.score)]++);
    const delta = (a: number, b: number, digits = 0, better: "up" | "down" = "up") => {
      const d = b - a;
      const good = better === "up" ? d > 0 : d < 0;
      const sign = d > 0 ? "+" : "";
      return `<span class='${d === 0 ? "m" : good ? "up" : "down"}'>${sign}${d.toFixed(digits)}</span>`;
    };
    const codes = [...new Set([...pCount.keys(), ...codeCount.keys()])]
      .filter((c) => CODE_LABEL[c])
      .sort((a, b) => (pCount.get(b) ?? 0) - (pCount.get(a) ?? 0));
    compare = `
<h2>Since the last audit</h2>
<table><thead><tr><th>Metric</th><th class="r">Before</th><th class="r">Now</th><th class="r">Change</th></tr></thead><tbody>
<tr><td>Average SEO score</td><td class='r'>${pAvg.toFixed(0)}</td><td class='r'><b>${avg.toFixed(0)}</b></td><td class='r'>${delta(pAvg, avg)}</td></tr>
<tr><td>Average excluding SKU</td><td class='r'>${pAvgNoSku.toFixed(0)}</td><td class='r'><b>${avgNoSku.toFixed(0)}</b></td><td class='r'>${delta(pAvgNoSku, avgNoSku)}</td></tr>
<tr><td>Good (90-100)</td><td class='r'>${pBands.good}</td><td class='r'>${bands.good}</td><td class='r'>${delta(pBands.good, bands.good)}</td></tr>
<tr><td>Critical (0-49)</td><td class='r'>${pBands.crit}</td><td class='r'>${bands.crit}</td><td class='r'>${delta(pBands.crit, bands.crit, 0, "down")}</td></tr>
<tr><td>Products with no issues except SKU</td><td class='r'>${prev.filter((r) => !r.issues.some((i) => i.field !== "SKU")).length}</td><td class='r'>${cleanNoSku}</td><td class='r'>${delta(prev.filter((r) => !r.issues.some((i) => i.field !== "SKU")).length, cleanNoSku)}</td></tr>
</tbody></table>
<h3>Issue counts before → now</h3>
<table><thead><tr><th style="width:16%">Field</th><th>Issue</th><th class="r">Before</th><th class="r">Now</th><th class="r">Change</th></tr></thead><tbody>
${codes
  .map((c) => {
    const [f, , l] = CODE_LABEL[c];
    const a = pCount.get(c) ?? 0;
    const b = cnt(c);
    return `<tr><td>${f}</td><td>${esc(l)}</td><td class='r'>${a}</td><td class='r'>${b}</td><td class='r'>${delta(a, b, 0, "down")}</td></tr>`;
  })
  .join("\n")}
</tbody></table>`;
  }

  // Fix first (exclude SKU)
  const fixFirst = rows
    .filter((r) => r.inStock && r.issues.some((i) => i.field !== "SKU" && i.severity !== "notice"))
    .sort((a, b) => b.totalSold - a.totalSold)
    .slice(0, 40);
  const fixRows = fixFirst
    .map(
      (r, i) =>
        `<tr><td>${i + 1}</td><td>${esc(r.name)}</td><td class='r'>${r.totalSold}</td><td class='r'>${r.score}</td><td>${r.issues
          .filter((x) => x.field !== "SKU" && x.severity !== "notice")
          .map((x) => `<b>${x.field}:</b> ${esc(x.label)}`)
          .join("<br>")}</td></tr>`,
    )
    .join("");

  // Details for warnings/critical (except sku_missing — too long to list)
  const detailCodes = Object.keys(CODE_LABEL).filter(
    (c) => c !== "sku_missing" && cnt(c) > 0 && CODE_LABEL[c][1] !== "notice",
  );
  const details = detailCodes
    .map((c) => {
      const list = rows.filter((r) => r.issues.some((i) => i.code === c));
      const shown = list.slice(0, 60);
      return `<h3>${esc(CODE_LABEL[c][2])} (${list.length})</h3><ul class='cols'>${shown
        .map((r) => `<li>${esc(r.name)} <span class='m'>— ${esc(r.issues.find((i) => i.code === c)!.label)}</span></li>`)
        .join("")}</ul>${list.length > shown.length ? `<p class='m'>…and ${list.length - shown.length} more (see the CSV).</p>` : ""}`;
    })
    .join("\n");

  const skuMissing = cnt("sku_missing");
  const inStockNoSku = rows.filter((r) => r.inStock && r.issues.some((i) => i.code === "sku_missing")).length;
  const contentIssues = rows.filter((r) => r.issues.some((i) => i.field !== "SKU" && i.severity !== "notice")).length;

  const findings = [
    `<li><b>SKU remains the biggest gap:</b> ${skuMissing} products (${pct(skuMissing, N).toFixed(1)}%) have no SKU, ${inStockNoSku} of them in stock. Google Shopping and product rich results use the barcode (GTIN) to identify products.</li>`,
    `<li><b>Content SEO is ${contentIssues ? "nearly" : ""} clean:</b> ${N - contentIssues} of ${N} products have no critical or warning issue outside SKU${contentIssues ? `; ${contentIssues} still do` : ""}.</li>`,
    cnt("description_thin")
      ? `<li><b>Thin full descriptions:</b> ${cnt("description_thin")} products have under 300 characters of product description — the long text on the product page.</li>`
      : "",
    cnt("brief_duplicate") || cnt("title_duplicate")
      ? `<li><b>Duplicates:</b> ${cnt("brief_duplicate")} briefs and ${cnt("title_duplicate")} meta titles are shared between products — usually duplicate listings of the same item.</li>`
      : "",
    cnt("sku_duplicate") ? `<li><b>${cnt("sku_duplicate")} products share a SKU</b> with another product — one barcode should belong to one product.</li>` : "",
  ].filter(Boolean);

  return `<!doctype html><html><head><meta charset="utf-8"><title>Product SEO Audit</title><style>
@page { size: A4; margin: 13mm; }
body { font-family: -apple-system, Helvetica, Arial, sans-serif; font-size: 9pt; color: #1d1d1f; line-height: 1.4; max-width: 1100px; margin: 0 auto; padding: 0 16px; background: #fff; }
h1 { font-size: 18pt; margin: 0 0 2px; } h2 { font-size: 13pt; margin: 18px 0 6px; border-bottom: 2px solid #eee; padding-bottom: 3px; page-break-after: avoid; }
h3 { font-size: 10.5pt; margin: 12px 0 2px; page-break-after: avoid; }
.m { color: #666; } .r { text-align: right; white-space: nowrap; }
.up { color: #0b7a3b; font-weight: 600; } .down { color: #c0262d; font-weight: 600; }
.stats { display: flex; gap: 8px; margin: 10px 0; flex-wrap: wrap; }
.stat { border: 1px solid #ddd; border-radius: 6px; padding: 6px 10px; min-width: 90px; }
.stat b { display: block; font-size: 15pt; }
.stat.good b { color: #0b7a3b; } .stat.fair b { color: #8a6d00; } .stat.poor b { color: #c25400; } .stat.crit b { color: #c0262d; }
table { width: 100%; border-collapse: collapse; margin: 4px 0; }
th, td { border-bottom: 1px solid #e5e5e5; padding: 3px 5px; text-align: left; vertical-align: top; }
th { background: #f4f4f4; } tr { page-break-inside: avoid; } thead { display: table-header-group; }
.bar { background: #eee; border-radius: 3px; height: 9px; width: 100%; } .fill { height: 9px; border-radius: 3px; }
.fill.good { background: #2e9e5b; } .fill.fair { background: #d4a017; } .fill.poor { background: #e07b22; } .fill.crit { background: #d64045; }
.b { font-size: 7.5pt; padding: 1px 5px; border-radius: 8px; color: #fff; } .b.crit { background: #d64045; } .b.warn { background: #e07b22; } .b.note { background: #8a8a8a; }
ul.cols { columns: 2; column-gap: 18px; margin: 4px 0; padding-left: 16px; } ul.cols li { break-inside: avoid; margin-bottom: 1px; }
.box { background: #f7f7f9; border-left: 3px solid #5b5bd6; padding: 6px 10px; margin: 8px 0; }
ol li { margin-bottom: 4px; }
@media (max-width: 640px) { ul.cols { columns: 1; } table { font-size: 8pt; } }
</style></head><body>
<h1>Bongoboti — Product SEO Health Audit</h1>
<div class="m">${N} products · generated ${generated.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })} ${generated.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })} · read-only audit of the live database</div>

<div class="stats">
  <div class="stat"><b>${avg.toFixed(0)}/100</b>Average SEO score</div>
  <div class="stat"><b>${avgNoSku.toFixed(0)}/100</b>Average excluding SKU</div>
  <div class='stat good'><b>${bands.good}</b>Good (90-100)</div><div class='stat fair'><b>${bands.fair}</b>Fair (75-89)</div><div class='stat poor'><b>${bands.poor}</b>Poor (50-74)</div><div class='stat crit'><b>${bands.crit}</b>Critical (0-49)</div>
  <div class="stat good"><b>${clean0}</b>No issues at all</div>
  <div class="stat good"><b>${cleanNoSku}</b>No issues except SKU</div>
</div>

<div class="box"><b>Key findings</b><ol>${findings.join("\n")}</ol></div>
${compare}
<h2>Health by field</h2>
<p class="m">"Healthy" means no critical or warning issue for that field. Notices are minor and not counted.</p>
<table><thead><tr><th style="width:17%">Field</th><th>Healthy share</th><th class="r" style="width:10%">Healthy</th><th class="r" style="width:10%">Missing</th><th class="r" style="width:14%">Other problems</th></tr></thead>
<tbody>${fieldRows}</tbody></table>

<h2>All issues found</h2>
<p class="m">${sevBadge("critical")} missing or broken · ${sevBadge("warning")} hurts ranking or click-through · ${sevBadge("notice")} minor clean-up</p>
<table><thead><tr><th style="width:16%">Field</th><th style="width:9%">Severity</th><th>Issue</th><th class="r">Products</th><th class="r">Share</th></tr></thead><tbody>${issueRows}</tbody></table>

<h2>Fix first: in-stock best sellers with SEO problems</h2>
${fixFirst.length
  ? `<p class="m">Top ${fixFirst.length} in-stock products by total sold that have a critical/warning issue (SKU left out so the list shows content fixes).</p>
<table><thead><tr><th>#</th><th style="width:30%">Product</th><th class="r">Sold</th><th class="r">Score</th><th>Problems</th></tr></thead><tbody>${fixRows}</tbody></table>`
  : `<p>No in-stock product has a content (non-SKU) critical or warning issue.</p>`}

<h2>Details by issue</h2>
${details || "<p class='m'>No critical or warning issues other than missing SKU.</p>"}

<p class="m" style="margin-top:18px">Scoring: each product starts at 100; −15 per critical, −6 per warning and −2 per notice issue. Length guides follow common Google display limits (title ~60 characters, description ~160).</p>
</body></html>`;
};

/* ───────── main ───────── */

const argVal = (f: string) => {
  const i = process.argv.indexOf(f);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const csvCell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

const main = async () => {
  const out = path.resolve(__dirname, "../../../seo-audit");
  fs.mkdirSync(out, { recursive: true });
  const generated = new Date();
  const name = argVal("--name") ?? `seo-audit-${generated.toISOString().slice(0, 10)}`;
  const comparePath = argVal("--compare");
  const prev: Result[] | null = comparePath ? JSON.parse(fs.readFileSync(comparePath, "utf8")) : null;

  mongoose.set("strictQuery", true);
  await mongoose.connect(DB);
  try {
    const products = await mongoose.connection.db
      .collection("products")
      .find({})
      .project({
        name: 1, slug: 1, brand: 1, productCategory: 1, isAvailable: 1, totalSold: 1, sku: 1,
        details: 1, productDescription: 1, metaTitle: 1, metaDescription: 1, keywords: 1, mainImageAlt: 1,
      })
      .toArray();

    const dup: Record<string, Map<string, number>> = { details: new Map(), sku: new Map(), metaTitle: new Map(), metaDescription: new Map() };
    for (const p of products) {
      const keys: [string, string][] = [
        ["details", norm(p.details)],
        ["sku", String(p.sku ?? "").trim()],
        ["metaTitle", norm(p.metaTitle)],
        ["metaDescription", norm(p.metaDescription)],
      ];
      for (const [k, v] of keys) if (v) dup[k].set(v, (dup[k].get(v) ?? 0) + 1);
    }

    const rows: Result[] = products
      .map((p) => {
        const issues = audit(p, dup);
        return {
          _id: String(p._id),
          name: clean(p.name),
          slug: p.slug,
          brand: clean(p.brand),
          category: clean(p.productCategory),
          inStock: !!p.isAvailable,
          totalSold: p.totalSold ?? 0,
          score: Math.max(0, 100 - issues.reduce((s, i) => s + PENALTY[i.severity], 0)),
          issues,
        };
      })
      .sort((a, b) => a.score - b.score || b.totalSold - a.totalSold);

    fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify(rows));

    const header = ["Product", "Slug", "Brand", "Category", "In stock", "Total sold", "SEO score", ...FIELDS];
    const lines = [header.map(csvCell).join(",")];
    for (const r of rows)
      lines.push(
        [
          r.name, r.slug, r.brand, r.category, r.inStock ? "Yes" : "No", r.totalSold, r.score,
          ...FIELDS.map((f) => r.issues.filter((i) => i.field === f).map((i) => `[${i.severity}] ${i.label}`).join("; ")),
        ]
          .map(csvCell)
          .join(","),
      );
    fs.writeFileSync(path.join(out, `${name}-products.csv`), "﻿" + lines.join("\n"));

    const htmlFile = path.join(out, `${name}-report.html`);
    fs.writeFileSync(htmlFile, buildHtml(rows, prev, generated));

    const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
    const pdfFile = path.join(out, `${name}-report.pdf`);
    if (fs.existsSync(chrome)) {
      try {
        execFileSync(chrome, ["--headless", "--disable-gpu", "--no-pdf-header-footer", `--print-to-pdf=${pdfFile}`, `file://${htmlFile}`], { stdio: "ignore", timeout: 120000 });
      } catch {
        console.warn("PDF export failed — HTML report is still available.");
      }
    }

    const avg = rows.reduce((s, r) => s + r.score, 0) / rows.length;
    console.log(`Audited ${rows.length} products — average score ${avg.toFixed(1)}`);
    const count = new Map<string, number>();
    rows.forEach((r) => new Set(r.issues.map((i) => i.code)).forEach((c) => count.set(c, (count.get(c) ?? 0) + 1)));
    console.log([...count.entries()].sort((a, b) => b[1] - a[1]).map(([c, n]) => `  ${c}: ${n}`).join("\n"));
    console.log(`\n${htmlFile}${fs.existsSync(pdfFile) ? `\n${pdfFile}` : ""}\n${path.join(out, `${name}-products.csv`)}\n${path.join(out, `${name}.json`)}`);
  } finally {
    await mongoose.disconnect();
  }
};

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
