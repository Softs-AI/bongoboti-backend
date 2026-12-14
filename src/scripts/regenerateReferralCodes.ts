/**
 * Usage (from bongoboti-backend):
 *   npx ts-node src/scripts/regenerateReferralCodes.ts --dry-run   # report only
 *   npx ts-node src/scripts/regenerateReferralCodes.ts             # write
 */
import mongoose from "mongoose";
import { DB } from "../Config";
import { regenerateMixedReferralCodes } from "../scriptsForMigrations";

const main = async () => {
  const dryRun = process.argv.includes("--dry-run");
  await mongoose.connect(DB);
  try {
    console.log("Summary:", await regenerateMixedReferralCodes({ dryRun }));
  } finally {
    await mongoose.disconnect();
  }
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
