/**
 * Seeds the saree taxonomy: weaving regions (Origins), Occasions and Fabrics.
 *
 * Idempotent: items are matched by slug and only missing ones are created.
 *
 *   npx ts-node src/scripts/seedSareeTaxonomy.ts --dry-run   # print the plan
 *   npx ts-node src/scripts/seedSareeTaxonomy.ts             # write to DATABASE
 */
import mongoose from "mongoose";

export type TaxonomyItem = {
  name: string;
  slug: string;
  brief: string;
  title?: string;
};

export const REGIONS: TaxonomyItem[] = [
  {
    name: "Dhakai",
    slug: "dhakai",
    title: "Dhakai Jamdani Sarees",
    brief: "Fine woven-in motifs on airy muslin, from Dhaka.",
  },
  {
    name: "Tangail",
    slug: "tangail",
    title: "Tangail Sarees",
    brief: "Light cotton and silk with bold borders, from Tangail.",
  },
  {
    name: "Benarasi",
    slug: "benarasi",
    title: "Benarasi Sarees",
    brief: "Rich zari brocade made for weddings.",
  },
];

export const OCCASIONS: TaxonomyItem[] = [
  { name: "Wedding", slug: "wedding", brief: "For brides and wedding guests" },
  { name: "Eid", slug: "eid", brief: "Festive picks for Eid" },
  { name: "Puja", slug: "puja", brief: "Traditional looks for Puja" },
  { name: "Party", slug: "party", brief: "Evening and party wear" },
  { name: "Daily Wear", slug: "daily-wear", brief: "Easy sarees for every day" },
];

export const FABRICS: TaxonomyItem[] = [
  { name: "Silk", slug: "silk", brief: "Smooth, lustrous and rich" },
  { name: "Cotton", slug: "cotton", brief: "Breathable and easy to wear" },
  { name: "Katan", slug: "katan", brief: "Heavy, durable silk with a firm drape" },
  { name: "Muslin", slug: "muslin", brief: "Sheer, featherlight and airy" },
  { name: "Georgette", slug: "georgette", brief: "Soft, flowing and lightweight" },
];

export type PlannedItem = TaxonomyItem & { id: number };

/**
 * Which of `wanted` are missing, in order, numbered from `startId`. Items whose
 * slug is in `existingSlugs` are skipped and reported, so a second run is a
 * no-op.
 */
export const planUpserts = (
  wanted: TaxonomyItem[],
  existingSlugs: string[],
  startId: number,
): { toCreate: PlannedItem[]; skipped: string[] } => {
  const have = new Set(existingSlugs);
  const skipped = wanted.filter((item) => have.has(item.slug)).map((i) => i.slug);
  const toCreate = wanted
    .filter((item) => !have.has(item.slug))
    .map((item, index) => ({ ...item, id: startId + index }));
  return { toCreate, skipped };
};

const main = async () => {
  const dryRun = process.argv.includes("--dry-run");
  // Loaded here so importing this file for its constants needs no database.
  const { DB } = await import("../Config");
  const { default: Occasion } = await import("../Models/OccasionModel");
  const { default: Fabric } = await import("../Models/FabricModel");
  const { default: Origin } = await import("../AdminModels/OriginModel");

  if (!dryRun) {
    mongoose.set("strictQuery", false);
    await mongoose.connect(DB);
  }

  const nextId = async (Model: any) => {
    if (dryRun) return 1;
    const last = await Model.findOne().sort({ id: -1 }).select("id").lean();
    return (last?.id ?? 0) + 1;
  };
  const slugsOf = async (Model: any): Promise<string[]> =>
    dryRun ? [] : (await Model.find().select("slug").lean()).map((d: any) => d.slug);

  const targets: [string, TaxonomyItem[], any, boolean][] = [
    ["Regions (Origin)", REGIONS, Origin, false],
    ["Occasions (Occasion)", OCCASIONS, Occasion, true],
    ["Fabrics (Fabric)", FABRICS, Fabric, true],
  ];

  for (const [label, items, Model, numbered] of targets) {
    const { toCreate, skipped } = planUpserts(
      items,
      await slugsOf(Model),
      await nextId(Model),
    );
    console.log(
      `${label}: create ${toCreate.length} [${toCreate.map((i) => i.slug).join(", ")}], already present ${skipped.length}`,
    );
    if (dryRun) continue;
    for (const item of toCreate) {
      const base = {
        name: item.name,
        slug: item.slug,
        metaTitle: item.title ?? `${item.name} Sarees | Bongoboti`,
        metaDescription: item.brief,
      };
      await Model.create(
        numbered
          ? { ...base, id: item.id, brief: item.brief, description: item.brief }
          : { ...base, title: item.title ?? item.name },
      );
    }
  }

  console.log(dryRun ? "Dry run: nothing written." : "Done.");
  if (!dryRun) await mongoose.disconnect();
};

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
