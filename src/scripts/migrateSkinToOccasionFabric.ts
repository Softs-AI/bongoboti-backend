/**
 * One-off migration for the skinType/skinConcern -> occasion/fabric rename.
 *
 *  - products: skinType -> occasion, skinConcern -> fabric ($rename)
 *  - collections: skintypes -> occasions, skinconcerns -> fabrics
 *  - settings: skinTypeSerial -> occasionSerial, skinConcernSerial -> fabricSerial
 *  - users: drops the skin profile fields (skinType, skinConcern, skinConcerns,
 *    skinSensitivity)
 *  - drops the skinquizresults collection
 *
 * Safe to re-run: every step checks whether there is anything left to do.
 *
 *   npx ts-node src/scripts/migrateSkinToOccasionFabric.ts --dry-run
 *   npx ts-node src/scripts/migrateSkinToOccasionFabric.ts
 */
import mongoose from "mongoose";

const main = async () => {
  const dryRun = process.argv.includes("--dry-run");
  const { DB } = await import("../Config");
  mongoose.set("strictQuery", false);
  await mongoose.connect(DB);
  const db = mongoose.connection.db!;
  const names = (await db.listCollections().toArray()).map((c) => c.name);
  const log = (msg: string) => console.log(`${dryRun ? "[dry-run] " : ""}${msg}`);

  const renameCollection = async (from: string, to: string) => {
    if (!names.includes(from)) return log(`collection ${from}: not present, skipped`);
    if (names.includes(to)) return log(`collection ${to}: already exists, ${from} left alone`);
    log(`collection ${from} -> ${to}`);
    if (!dryRun) await db.collection(from).rename(to);
  };
  await renameCollection("skintypes", "occasions");
  await renameCollection("skinconcerns", "fabrics");

  const rename = async (coll: string, map: Record<string, string>) => {
    for (const [from, to] of Object.entries(map)) {
      const n = await db.collection(coll).countDocuments({ [from]: { $exists: true } });
      log(`${coll}.${from} -> ${to}: ${n} document(s)`);
      if (n && !dryRun) await db.collection(coll).updateMany({ [from]: { $exists: true } }, { $rename: { [from]: to } });
    }
  };
  await rename("products", { skinType: "occasion", skinConcern: "fabric" });
  await rename("settings", { skinTypeSerial: "occasionSerial", skinConcernSerial: "fabricSerial" });

  const skinProfile = ["skinType", "skinConcern", "skinConcerns", "skinSensitivity"];
  const users = await db.collection("users").countDocuments({ $or: skinProfile.map((k) => ({ [k]: { $exists: true } })) });
  log(`users with skin profile fields: ${users}`);
  if (users && !dryRun) {
    await db.collection("users").updateMany({}, { $unset: Object.fromEntries(skinProfile.map((k) => [k, ""])) });
  }

  if (names.includes("skinquizresults")) {
    log("drop collection skinquizresults");
    if (!dryRun) await db.collection("skinquizresults").drop();
  }

  await mongoose.disconnect();
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
