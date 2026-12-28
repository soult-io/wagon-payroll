/**
 * PAY-312 — the schedulers' stop(). The payroll scheduler's ends the outbox drain between two
 * mails. pg-boss needs a real Postgres, so an in-memory fake records the
 * workers; its stop() waits for the running handlers, as a graceful stop does.
 * The mail transport is a fake too; the SQL is real (PGlite). Synthetic data
 * only.
 *
 * Because the fake stop() waits for the drain, a scheduler that aborts the
 * drain only after boss.stop() sends every mail and fails here.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asc } from "drizzle-orm";
import { emailOutbox } from "@payroll/db";
import { EVENT_TYPE } from "@payroll/notifications";
import { createTestApp, type TestContext } from "./helpers.js";

const OUTBOX_QUEUE = "email-outbox-drain";
const SUBJECTS = ["mail-1", "mail-2", "mail-3"];

const boss = vi.hoisted(() => ({
  handlers: new Map<string, () => Promise<void>>(),
  running: new Set<Promise<void>>(),
  stops: [] as unknown[],
}));

vi.mock("pg-boss", () => {
  class PgBoss {
    async start() {}
    async createQueue() {}
    async schedule() {}
    async unschedule() {}
    async work(queue: string, handler: () => Promise<void>) {
      boss.handlers.set(queue, handler);
    }
    async stop(options: unknown) {
      boss.stops.push(options);
      await Promise.allSettled(boss.running);
    }
  }
  return { PgBoss };
});

const mail = vi.hoisted(() => ({
  started: [] as string[],
  delivered: [] as string[],
  /** Runs while a mail is being sent; the mail is delivered when it resolves. */
  during: async (_subject: string): Promise<void> => {},
}));

vi.mock("nodemailer", () => ({
  default: {
    createTransport: () => ({
      sendMail: async ({ subject }: { subject: string }) => {
        mail.started.push(subject);
        await mail.during(subject);
        mail.delivered.push(subject);
      },
    }),
  },
}));

const { startScheduler } = await import("../src/payroll/scheduler.js");
const { startRecurringInvoiceScheduler } = await import("../src/contractors/scheduler.js");

let t: TestContext;

const start = () =>
  startScheduler({ db: t.db, config: t.config, databaseUrl: "postgres://unused.test/unused" });

/** Run the outbox worker the way pg-boss does: stop() knows it is running. */
function runOutboxJob(): Promise<void> {
  const handler = boss.handlers.get(OUTBOX_QUEUE);
  if (!handler) throw new Error(`no worker for ${OUTBOX_QUEUE}`);
  const job = handler();
  boss.running.add(job);
  return job.finally(() => boss.running.delete(job));
}

const rows = () => t.db.select().from(emailOutbox).orderBy(asc(emailOutbox.id));

beforeAll(async () => {
  t = await createTestApp({
    emailMode: "smtp",
    smtp: { host: "smtp.test", port: 587, user: "", from: "payroll@example.test", secure: false },
  });
});

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  boss.handlers.clear();
  boss.running.clear();
  boss.stops.length = 0;
  mail.started.length = 0;
  mail.delivered.length = 0;
  mail.during = async () => {};
  await t.db.delete(emailOutbox);
  await t.db.insert(emailOutbox).values(
    SUBJECTS.map((subject) => ({
      userId: "synthetic-user",
      eventType: EVENT_TYPE.payslipIssued,
      subject,
      bodyHtml: `<p>${subject}</p>`,
      recipientEmail: "someone@example.test",
    })),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("stop() of the payroll scheduler", () => {
  it("during a mail: finishes it, sends no other, and the next start sends the rest", async () => {
    const before = await rows();
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const firstMail = new Promise<void>((sending) => {
      mail.during = async () => {
        sending();
        await released;
      };
    });

    const scheduler = await start();
    const job = runOutboxJob();
    await Promise.race([firstMail, job]); // the job cannot end before the release
    expect(mail.started).toEqual(["mail-1"]);
    expect(mail.delivered).toEqual([]);

    const stopped = scheduler.stop();
    release();
    await Promise.all([job, stopped]);
    expect(boss.stops).toEqual([{ graceful: true, timeout: 7000 }]);
    expect(mail.started).toEqual(["mail-1"]);
    expect(mail.delivered).toEqual(["mail-1"]);
    const after = await rows();
    expect(after[0]).toMatchObject({ status: "sent", attempts: 1 });
    expect(after.slice(1)).toEqual(before.slice(1));
    expect(after.slice(1).every((r) => r.status === "pending" && r.attempts === 0)).toBe(true);

    // After the restart: the rest, so each mail went out once.
    await start();
    await runOutboxJob();
    expect(mail.delivered).toEqual(SUBJECTS);
    expect((await rows()).every((r) => r.status === "sent" && r.attempts === 1)).toBe(true);
  });

  it("a job that begins after stop() sends nothing", async () => {
    const before = await rows();
    const scheduler = await start();
    await scheduler.stop();
    await runOutboxJob();
    expect(mail.started).toEqual([]);
    expect(await rows()).toEqual(before);
  });

  it("without a stop the job sends every mail", async () => {
    await start();
    await runOutboxJob();
    expect(mail.delivered).toEqual(SUBJECTS);
    expect(boss.stops).toEqual([]);
  });
});

describe("stop() of the contractor scheduler", () => {
  it("waits for pg-boss, with the same limit", async () => {
    const scheduler = await startRecurringInvoiceScheduler({
      db: t.db,
      config: t.config,
      databaseUrl: "postgres://unused.test/unused",
    });
    let release!: () => void;
    boss.running.add(
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    let stopped = false;
    const stopping = scheduler.stop().then(() => {
      stopped = true;
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(boss.stops).toEqual([{ graceful: true, timeout: 7000 }]);
    expect(stopped).toBe(false);
    release();
    await stopping;
  });
});
