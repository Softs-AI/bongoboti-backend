/**
 * Usage (from bongoboti-backend):
 *   npx ts-node src/scripts/recalculateUserStats.ts --dry-run   # report only
 *   npx ts-node src/scripts/recalculateUserStats.ts             # write
 */
import mongoose from "mongoose";
import { DB } from "../Config";
import { resetAndRecalculateUserStats } from "../scriptsForMigrations";

const main = async () => {
  const dryRun = process.argv.includes("--dry-run");
  await mongoose.connect(DB);
  try {
    const summary = await resetAndRecalculateUserStats({ dryRun });
    console.log("Summary:", summary);
  } finally {
    await mongoose.disconnect();
  }
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
