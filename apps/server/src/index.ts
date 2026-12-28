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
let stopping = false;
const { app, config, db, handlers } = await buildApp({
  ...(schedulerEnabled
    ? {
        onScheduleChange: async () => {
          // While stopping, pg-boss may be closed; the next boot reads the schedule.
          if (!stopping) await onScheduleChange?.();
        },
      }
    : {}),
});

// PAY-312: on a stop, the requests, the jobs and the mail under way are finished.
// The database stays open until the process ends: closing it would refuse the
// queries of work that is still running, and their errors name the parameters.
const stops: (() => Promise<void>)[] = [];
/** Schedulers and server on their way up. The work before it can be cut off: it runs again at the next boot. */
let comingUp: Promise<void> | undefined;
stopOnSignals({
  close: async () => {
    stopping = true;
    await comingUp?.catch(() => {}); // logged by start()
    // Together, so that the limits (7 seconds each) fit.
    await stopAll(stops);
  },
  log: (msg) => app.log.info(msg),
});

async function closeServer(): Promise<void> {
  // A connection that was busy stays open after its answer, one with half a
  // request never ends: both would hold app.close().
  const idle = setInterval(() => app.server.closeIdleConnections(), 100);
  const cut = setTimeout(() => app.server.closeAllConnections(), 7000);
  try {
    await app.close();
  } finally {
    clearInterval(idle);
    clearTimeout(cut);
  }
  await handlers.finished();
}

/** Ends early when a stop begins. */
async function comeUp(): Promise<void> {
  if (schedulerEnabled) {
    const scheduler = await startScheduler({ db, config, databaseUrl: databaseUrl(config) });
    stops.push(scheduler.stop);
    onScheduleChange = scheduler.syncSchedules;
    app.log.info("pg-boss scheduler started");
  }
  if (recurringSchedulerEnabled && !stopping) {
    const recurring = await startRecurringInvoiceScheduler({
      db,
      config,
      databaseUrl: databaseUrl(config),
    });
    stops.push(recurring.stop);
    app.log.info("pg-boss contractor recurring-invoice scheduler started");
  }
  if (stopping) return;
  await app.listen({ port: config.port, host: config.host });
  stops.push(closeServer);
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
    if (stopping) return;
    comingUp = comeUp();
    await comingUp;
  } catch (err) {
    app.log.error(err);
    if (!stopping) process.exit(1); // else the stop ends the process
  }
};

void start();
