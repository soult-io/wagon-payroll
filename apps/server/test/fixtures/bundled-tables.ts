/**
 * What the bundled seed (seedDatabase) installs, written down by the test
 * author from the release's seed list — NOT read from the code under test.
 * Expectations that depend on which tables ship are derived from these.
 *
 * PAY-183: federal 2025, 2026, 2027.
 * PAY-187: the 2027 state tables. Keep BUNDLED_STATES_2027 equal to the
 * `<ST>-2027.json` files in packages/db/src/seeds/state-taxes (seed-2027.test.ts
 * checks this and fails when a file is added without updating the list).
 */

export const BUNDLED_FEDERAL_YEARS = [2025, 2026, 2027] as const;

/** USPS codes with a bundled 2027 state withholding table (PAY-187). */
export const BUNDLED_STATES_2027: readonly string[] = [
  // kind "none" (no wage income tax)
  "AK",
  "FL",
  "NH",
  "NV",
  "SD",
  "TN",
  "TX",
  "WA",
  "WY",
  // rate states
  "CA",
  "CO",
  "IA",
  "MO",
  "NE",
  "NY",
  "PA",
  "SC",
  "VA",
];

/** True when IL 2027 ships in the bundle. */
export const IL_2027_BUNDLED = BUNDLED_STATES_2027.includes("IL");

/**
 * latestCoveredYear for a database holding only the bundle and an IL worker
 * paid every year, asked on or after 2027: 2027 needs federal 2027 (bundled)
 * AND IL 2027.
 */
export const IL_WORKER_LATEST_BUNDLED: number = IL_2027_BUNDLED ? 2027 : 2026;

/** Highest state_tax_configs year in the bundle. */
export const MAX_BUNDLED_STATE_YEAR: number = BUNDLED_STATES_2027.length > 0 ? 2027 : 2026;
