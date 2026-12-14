/**
 * Export every product that still has no SKU (barcode), with whatever the
 * Firecrawl search found for it, so the team can fill them in by hand.
 *
 * Usage (from bongoboti-backend):
 *   npx ts-node src/scripts/barcode/exportMissingSku.ts
 * Writes seo-audit/products-without-sku-<date>.csv
 */
import fs from "fs";
import path from "path";
import mongoose from "mongoose";
import { DB } from "../../Config";

const OUT = path.resolve(__dirname, "../../../seo-audit");
const csv = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

(async () => {
  // Latest Firecrawl report: candidate barcodes + reason per slug.
  const reports = fs.readdirSync(OUT).filter((f) => /^barcode-firecrawl-report-.*\.csv$/.test(f)).sort();
  const found = new Map<string, { status: string; code: string; sites: string; note: string }>();
  if (reports.length) {
    const lines = fs.readFileSync(path.join(OUT, reports[reports.length - 1]), "utf8").replace(/^﻿/, "").split("\n").slice(1);
    for (const line of lines) {
      const cells = [...line.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1].replace(/""/g, '"'));
      const [status, , slug, , code, sites, note] = cells;
      if (slug) found.set(slug, { status, code, sites, note });
    }
  }
  const cache = path.join(OUT, ".barcode-cache", "firecrawl.json");
  const searched = new Set(fs.existsSync(cache) ? Object.keys(JSON.parse(fs.readFileSync(cache, "utf8"))) : []);

  mongoose.set("strictQuery", true);
  await mongoose.connect(DB);
  try {
    const docs = await mongoose.connection.db
      .collection("products")
      .find({ $or: [{ sku: { $exists: false } }, { sku: null }, { sku: /^\s*$/ }] })
      .project({ name: 1, slug: 1, brand: 1, productCategory: 1, size: 1, isAvailable: 1, availableQuantity: 1, totalSold: 1 })
      .toArray();
    docs.sort((a, b) => (b.totalSold ?? 0) - (a.totalSold ?? 0));

    const rows = docs.map((d) => {
      const f = found.get(d.slug);
      const result = !searched.has(String(d._id))
        ? "Not searched"
        : f?.status === "review"
          ? "Candidate found — please verify"
          : "Not found online";
      return [
        d.name, d.brand, d.productCategory, d.size, d.isAvailable ? "Yes" : "No", d.availableQuantity ?? 0,
        d.totalSold ?? 0, result, f?.status === "review" ? f.code : "", f?.status === "review" ? f.sites : "",
        f?.status === "review" ? f.note : "", "", d.slug, String(d._id),
      ];
    });
    const header = [
      "Product", "Brand", "Category", "Size", "In stock", "Stock qty", "Total sold", "Search result",
      "Candidate barcode(s)", "Seen on", "Why not saved", "Barcode (fill in)", "Slug", "Product ID",
    ];
    const file = path.join(OUT, `products-without-sku-${new Date().toISOString().slice(0, 10)}.csv`);
    fs.writeFileSync(file, "﻿" + [header, ...rows].map((r) => r.map(csv).join(",")).join("\n"));

    const count = (k: string) => rows.filter((r) => r[7] === k).length;
    console.log(`Products without SKU: ${rows.length}`);
    console.log(`  In stock: ${rows.filter((r) => r[4] === "Yes").length}`);
    console.log(`  Candidate found — please verify: ${count("Candidate found — please verify")}`);
    console.log(`  Not found online: ${count("Not found online")}`);
    console.log(`  Not searched: ${count("Not searched")}`);
    console.log(file);
  } finally {
    await mongoose.disconnect();
  }
})();
