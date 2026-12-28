/**
 * Payroll API server entrypoint.
 *
 * Note (2026-08-19): the ghcr package `soult-io/payroll-app` is PUBLIC, matching
 * the repo — the published image is part of the open-source artifact surface and
 * is pullable by anyone. The package was recreated this day after deleting the
 * private pre-open-source one; CI-created packages inherit repo visibility.
 *
 * PAY-68 (2026-09-26): the repo is now soult-io/wagon-payroll and the image is
 * published as `soult-io/wagon-payroll`. `soult-io/payroll-app` received tags up
 * to v1.25.0 and receives nothing after it; its old tags stay pullable. Neither
 * package is ever deleted.
 */

import { buildApp } from "./app.js";
import { databaseUrl } from "./config.js";
import { startScheduler } from "./payroll/scheduler.js";
import { startRecurringInvoiceScheduler } from "./contractors/scheduler.js";
import { backfillFiledW2Figures } from "./filings/w2-filed.js";
import { backfillW2Furnishings, sweepW2FurnishedFigures } from "./filings/w2-furnish.js";
import { errorClass } from "./filings/shared.js";
import { stopAll, stopOnSignals } from "./shutdown.js";

// Scheduler is wired here (not in buildApp) so integration tests boot the app
// without pg-boss, which needs a real Postgres.
const schedulerEnabled =
  process.env.SCHEDULER_ENABLED !== "false" && process.env.NODE_ENV !== "test";
// Spec 12 separate-scheduler amendment: the contractor recurring-invoice
// scheduler is registered and can be disabled INDEPENDENTLY of payroll.
const recurringSchedulerEnabled =
  process.env.RECURRING_SCHEDULER_ENABLED !== "false" && process.env.NODE_ENV !== "test";

let onScheduleChange: (() => Promise<void>) | undefined;
const { app, config, db, database } = await buildApp({
  ...(schedulerEnabled
    ? {
        onScheduleChange: async () => {
          await onScheduleChange?.();
        },
      }
    : {}),
});

// PAY-312: requests and jobs under way are finished, all at the same time, so
// that the limits fit. (An onClose hook would tell the schedulers to stop only
// after the last request.) Before the server listens there is nothing to finish
// but the jobs; the start work runs again at the next boot.
const schedulerStops: (() => Promise<void>)[] = [];
let closeServer: (() => Promise<void>) | undefined;
stopOnSignals({
  close: async () => {
    const stops = [...schedulerStops, ...(closeServer ? [closeServer] : [])];
    if (stops.length === 0) return;
    await stopAll(stops);
    await database.close();
  },
  log: (msg) => app.log.info(msg),
});

/** A connection that was busy stays open after its answer and would hold app.close(). */
async function closeListening(): Promise<void> {
  const idle = setInterval(() => app.server.closeIdleConnections(), 100);
  try {
    await app.close();
  } finally {
    clearInterval(idle);
  }
}

const start = async () => {
  try {
    if (config.nodeEnv !== "production" && config.sessionSecret.startsWith("dev-only")) {
      app.log.warn(
        "using dev fallback session secret — set SECRETS_DIR/session-secret in production",
      );
    }
    // PAY-206 review round D4: the one-shot W-2 furnishing backfill runs at
    // boot (idempotent via its app_settings flag), before any request can
    // issue a late run. A failure never stops the boot; the daily tick retries.
    try {
      const backfill = await backfillW2Furnishings({ db, config });
      if (!backfill.skipped) app.log.info(`W-2 furnishing backfill: ${JSON.stringify(backfill)}`);
    } catch (err) {
      app.log.error(`W-2 furnishing backfill failed (${errorClass(err)})`);
    }
    // PAY-223: freeze the figures of furnishing rows written without a
    // freeze (previous release, rollback window). Counts only; a failure
    // never stops the boot and the daily tick retries.
    try {
      const sweep = await sweepW2FurnishedFigures({ db, config });
      if (sweep.frozen + sweep.unreconstructable + sweep.failed > 0) {
        app.log.info(`W-2 frozen figures sweep: ${JSON.stringify(sweep)}`);
      }
    } catch (err) {
      app.log.error(`W-2 frozen figures sweep failed (${errorClass(err)})`);
    }
    // PAY-236: W-2/W-3s marked filed by an earlier release get their
    // employee's figures from the stored filed worksheet. Counts only; a
    // failure never stops the boot and the daily tick retries.
    try {
      const filed = await backfillFiledW2Figures({ db, config });
      if (filed.frozen + filed.unreconstructable + filed.failed > 0) {
        app.log.info(`W-2 filed figures backfill: ${JSON.stringify(filed)}`);
      }
    } catch (err) {
      app.log.error(`W-2 filed figures backfill failed (${errorClass(err)})`);
    }
    if (schedulerEnabled) {
      const scheduler = await startScheduler({ db, config, databaseUrl: databaseUrl(config) });
      onScheduleChange = scheduler.syncSchedules;
      schedulerStops.push(scheduler.stop);
      app.log.info("pg-boss scheduler started");
    }
    if (recurringSchedulerEnabled) {
      const recurring = await startRecurringInvoiceScheduler({
        db,
        config,
        databaseUrl: databaseUrl(config),
      });
      schedulerStops.push(recurring.stop);
      app.log.info("pg-boss contractor recurring-invoice scheduler started");
    }
    await app.listen({ port: config.port, host: config.host });
    closeServer = closeListening;
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
};

void start();
