/**
 * Writes the SEO content in taxonomySeoContent.ts onto the matching brands and
 * categories (matched by slug). Slugs that do not exist only produce a warning.
 *
 *   npx ts-node src/scripts/applyTaxonomySeo.ts --dry-run   # print the plan
 *   npx ts-node src/scripts/applyTaxonomySeo.ts             # write to DATABASE
 */
import mongoose from "mongoose";
import { TAXONOMY_CONTENT } from "./taxonomySeoContent";

const main = async () => {
  const dryRun = process.argv.includes("--dry-run");
  const { DB } = await import("../Config");
  const { default: Category } = await import("../Models/CategoriesModel");
  const { default: Brand } = await import("../Models/BrandsModel");

  mongoose.set("strictQuery", false);
  await mongoose.connect(DB);

  for (const item of TAXONOMY_CONTENT) {
    const Model: any = item.kind === "brand" ? Brand : Category;
    const { kind, slug, reason, ...fields } = item;
    const found = await Model.findOne({ slug }).select("_id").lean();
    if (!found) {
      console.warn(`skip ${kind} "${slug}": not found`);
      continue;
    }
    console.log(`${dryRun ? "would update" : "update"} ${kind} "${slug}" (${reason})`);
    if (!dryRun) await Model.updateOne({ slug }, { $set: fields });
  }

  await mongoose.disconnect();
};

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
