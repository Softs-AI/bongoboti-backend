/**
 * Drops the product fields and collections that attributes replaced. Old values
 * are not carried over. Refuses any database that is not on this machine.
 *
 *   DATABASE=mongodb://127.0.0.1:27018/bongoboti npx ts-node src/scripts/resetAttributes.ts --dry-run
 */
import mongoose from "mongoose";

const FIELDS = ["fabric", "occasion", "origin", "size", "ingredients"];
const COLLECTIONS = ["fabrics", "occasions", "origins"];

export const isLocalMongo = (url: string): boolean => {
  const hosts = /^mongodb:\/\/(?:[^@/]*@)?([^/?]+)/.exec(String(url ?? ""))?.[1];
  return Boolean(hosts) && hosts!.split(",").every((h) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(h));
};

const main = async () => {
  const url = process.env.DATABASE ?? "";
  if (!isLocalMongo(url)) {
    throw new Error("DATABASE must point at localhost or 127.0.0.1. Nothing was changed.");
  }
  const dryRun = process.argv.includes("--dry-run");
  await mongoose.connect(url);
  const db = mongoose.connection.db;
  const filter = { $or: FIELDS.map((f) => ({ [f]: { $exists: true } })) };
  console.log(`Products holding removed fields: ${await db.collection("products").countDocuments(filter)}`);
  const present = (await db.listCollections().toArray()).map((c) => c.name);
  const drop = COLLECTIONS.filter((c) => present.includes(c));
  console.log(`Collections to drop: ${drop.join(", ") || "none"}`);
  if (!dryRun) {
    await db.collection("products").updateMany(filter, { $unset: Object.fromEntries(FIELDS.map((f) => [f, ""])) });
    for (const name of drop) await db.dropCollection(name);
  }
  console.log(dryRun ? "Dry run: nothing written." : "Done.");
  await mongoose.disconnect();
};

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
