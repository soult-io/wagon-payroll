/**
 * Seed CLI (spec 1: company row, every bundled year's tax tables, default pay schedule).
 * Idempotent — safe to run on every deploy.
 *
 * Usage: pnpm seed
 */

import { BUNDLED_FEDERAL_TAX_YEARS, SEED_COMPANY_NAME, seedDatabase } from "@payroll/db";
import { loadConfig } from "../config.js";
import { createDb } from "../db.js";

const config = loadConfig();
const bundledYears = BUNDLED_FEDERAL_TAX_YEARS.join(", ");
const { db, close } = createDb(config);

try {
  await seedDatabase(db);
  console.log(
    `Seed complete: company (${SEED_COMPANY_NAME}), tax_config/brackets ${bundledYears}, default pay schedule.`,
  );
} finally {
  await close();
}
