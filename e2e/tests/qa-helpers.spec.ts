/**
 * Guards for the shared helpers in qa.ts: the live-QA login backoff (spec 18,
 * PAY-55) and the ephemeral state loader (AGENTIC-61).
 *
 * ONE test per guard on purpose. They live in Playwright's testDir, so each is
 * ingested by the verify summary and rendered as a journey card; one test per
 * assertion would put pseudo-journeys ("extendedTimeoutMs is monotonic…") on
 * the very dashboard spec 18 cleaned up. `expect.soft` keeps every failure of
 * a guard visible in its one card.
 *
 * They request no page/browser fixture, so they cost a worker slot and nothing
 * else. The backoff guard exists because its invariant is invisible at runtime:
 * a backoff longer than the test budget does not error, it just guarantees a
 * timeout, which then gets relabelled "flaky" and — before spec 18 — "PASS".
 */

import { expect, test } from "@playwright/test";
import {
  LIVE_QA,
  LOGIN_BACKOFF_SLACK_MS,
  LOGIN_RATE_LIMIT_BACKOFF_MS,
  extendedTimeoutMs,
  loadEphemeralState,
} from "./qa.js";

test("guard: the login rate-limit backoff fits inside the extended test budget", () => {
  // Not a wish — a statement of the situation the helper must handle. The
  // suite's timeout is 60s (e2e/playwright.config.ts) and the credential
  // rate-limit window is longer, so loginAs MUST extend its own budget.
  expect.soft(LOGIN_RATE_LIMIT_BACKOFF_MS).toBeGreaterThan(60_000);

  const extended = extendedTimeoutMs(60_000, LOGIN_RATE_LIMIT_BACKOFF_MS);
  expect.soft(extended).toBeGreaterThan(60_000 + LOGIN_RATE_LIMIT_BACKOFF_MS);
  expect.soft(extended).toBe(60_000 + LOGIN_RATE_LIMIT_BACKOFF_MS + LOGIN_BACKOFF_SLACK_MS);

  // test.setTimeout(0) means "no timeout". Adding to it would silently impose
  // one, so 0 must stay 0.
  expect.soft(extendedTimeoutMs(0, LOGIN_RATE_LIMIT_BACKOFF_MS)).toBe(0);

  expect.soft(extendedTimeoutMs(60_000, 10_000)).toBeLessThan(extendedTimeoutMs(60_000, 20_000));
});

test("guard: a missing ephemeral state file fails a CI run instead of skipping specs", () => {
  const missing = test.info().outputPath("no-such-state.json");

  expect.soft(() => loadEphemeralState(missing, true)).toThrow(/ephemeral state/);
  expect.soft(loadEphemeralState(missing, false)).toBeNull();

  // The default, as the specs call it: required in CI, except against live QA.
  if (process.env.CI && !LIVE_QA) {
    expect.soft(() => loadEphemeralState(missing)).toThrow(/ephemeral state/);
  } else {
    expect.soft(loadEphemeralState(missing)).toBeNull();
  }
});
