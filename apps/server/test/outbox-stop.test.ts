/**
 * PAY-312 — drainOutbox stops between two mails when its signal is aborted, so
 * a server stop does not cut a mail off between "sent" and "marked sent". Real
 * SQL via the PGlite harness; only the mail transport is a fake. Synthetic
 * data only.
 *
 * Contract: the mail being sent is finished and marked as today, no further row
 * is touched, the result counts only what was done. Aborted before the call:
 * nothing is sent. Without a signal nothing changes.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { asc, eq } from "drizzle-orm";
import { emailOutbox, notificationSettings } from "@payroll/db";
import { EVENT_TYPE } from "@payroll/notifications";
import { createTestApp, type TestContext } from "./helpers.js";
import { type DrainDeps, drainOutbox, type MailTransport } from "../src/notify/outbox.js";

const USER = "synthetic-user";
const SUBJECTS = ["mail-1", "mail-2", "mail-3", "mail-4"];
const NOTHING = { sent: 0, suppressed: 0, failed: 0, retriedLater: 0, logged: 0 };

let t: TestContext;

/** Records every delivered mail; `during` runs while a mail is being sent. */
class FakeTransport implements MailTransport {
  delivered: string[] = [];
  constructor(private readonly during: (subject: string) => void = () => {}) {}
  async sendMail(message: { subject: string }) {
    this.during(message.subject);
    // Still sending after the abort: the drain must wait for this mail.
    await new Promise((resolve) => setImmediate(resolve));
    this.delivered.push(message.subject);
  }
}

function drain(deps: Partial<DrainDeps> & { signal?: AbortSignal }) {
  return drainOutbox({
    db: t.db,
    config: t.config,
    resolveRecipientEmail: async () => "someone@example.test",
    ...deps,
  });
}

const rows = () => t.db.select().from(emailOutbox).orderBy(asc(emailOutbox.id));

/** [subject, status, attempts] of every row, in queue order. */
async function states() {
  return (await rows()).map((r) => [r.subject, r.status, r.attempts]);
}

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
  await t.db.delete(notificationSettings);
  await t.db.delete(emailOutbox);
  await t.db.insert(emailOutbox).values(
    SUBJECTS.map((subject) => ({
      userId: USER,
      eventType: EVENT_TYPE.payslipIssued,
      subject,
      bodyHtml: `<p>${subject}</p>`,
    })),
  );
});

describe("drainOutbox with a stop signal", () => {
  it("aborted during mail 2 of 4: finishes it, leaves 3 and 4, a later drain sends those", async () => {
    const before = await rows();
    const stop = new AbortController();
    const transport = new FakeTransport((subject) => {
      if (subject === "mail-2") stop.abort();
    });

    const result = await drain({ transport, signal: stop.signal });
    expect(transport.delivered).toEqual(["mail-1", "mail-2"]);
    expect(result).toEqual({ ...NOTHING, sent: 2 });
    expect(await states()).toEqual([
      ["mail-1", "sent", 1],
      ["mail-2", "sent", 1],
      ["mail-3", "pending", 0],
      ["mail-4", "pending", 0],
    ]);
    expect((await rows()).slice(2)).toEqual(before.slice(2));

    // After the restart: exactly the rest, so each mail went out once.
    expect(await drain({ transport })).toEqual({ ...NOTHING, sent: 2 });
    expect(transport.delivered).toEqual(SUBJECTS);
    expect((await rows()).every((r) => r.status === "sent" && r.attempts === 1)).toBe(true);
  });

  it("a mail that fails while aborting gets its attempt recorded, the rest is untouched", async () => {
    const before = await rows();
    const stop = new AbortController();
    const transport = new FakeTransport((subject) => {
      if (subject !== "mail-2" || stop.signal.aborted) return;
      stop.abort();
      throw new Error("synthetic SMTP failure");
    });

    const result = await drain({ transport, signal: stop.signal });
    expect(result).toEqual({ ...NOTHING, sent: 1, failed: 1 });
    expect(transport.delivered).toEqual(["mail-1"]);
    const after = await rows();
    expect(after[1]).toMatchObject({
      status: "pending",
      attempts: 1,
      lastError: "synthetic SMTP failure",
    });
    expect(after[1]?.lastAttemptAt).toBeInstanceOf(Date);
    expect(after.slice(2)).toEqual(before.slice(2));

    // Mail 2 waits for its backoff; 3 and 4 go out now.
    expect(await drain({ transport })).toEqual({ ...NOTHING, sent: 2, retriedLater: 1 });
    expect(transport.delivered).toEqual(["mail-1", "mail-3", "mail-4"]);

    // Backoff over: mail 2 goes out, and each mail went out once in total.
    await t.db.update(emailOutbox).set({ lastAttemptAt: new Date(Date.now() - 86_400_000) });
    expect(await drain({ transport })).toEqual({ ...NOTHING, sent: 1 });
    expect([...transport.delivered].sort()).toEqual(SUBJECTS);
  });

  it("already aborted at the call: nothing is sent and no row changes", async () => {
    const before = await rows();
    const transport = new FakeTransport();
    const result = await drain({ transport, signal: AbortSignal.abort() });
    expect(result).toEqual(NOTHING);
    expect(transport.delivered).toEqual([]);
    expect(await rows()).toEqual(before);
    expect(before.every((r) => r.status === "pending" && r.attempts === 0)).toBe(true);
  });

  it("after the abort an opted-out row is not suppressed and a waiting row is not counted", async () => {
    // Row 3 waits for its backoff, row 4 is of a type the user turned off.
    const [, , third, fourth] = await rows();
    if (!third || !fourth) throw new Error("four rows expected");
    await t.db
      .update(emailOutbox)
      .set({ attempts: 1, lastAttemptAt: new Date() })
      .where(eq(emailOutbox.id, third.id));
    await t.db
      .update(emailOutbox)
      .set({ eventType: EVENT_TYPE.changeRequestApproved })
      .where(eq(emailOutbox.id, fourth.id));
    await t.db
      .insert(notificationSettings)
      .values({ userId: USER, eventType: EVENT_TYPE.changeRequestApproved, enabled: false });
    const before = await rows();

    const stop = new AbortController();
    const transport = new FakeTransport((subject) => {
      if (subject === "mail-2") stop.abort();
    });
    expect(await drain({ transport, signal: stop.signal })).toEqual({ ...NOTHING, sent: 2 });
    expect((await rows()).slice(2)).toEqual(before.slice(2));

    // The same rows without a signal: counted and suppressed, as today.
    expect(await drain({ transport })).toEqual({ ...NOTHING, retriedLater: 1, suppressed: 1 });
  });

  it("log mode stops between two mails too", async () => {
    const stop = new AbortController();
    const lines: string[] = [];
    const result = await drain({
      config: { ...t.config, emailMode: "log" },
      signal: stop.signal,
      log: (line) => {
        lines.push(line);
        if (lines.length === 2) stop.abort();
      },
    });
    expect(result).toEqual({ ...NOTHING, logged: 2 });
    expect(lines).toHaveLength(2);
    expect((await rows()).map((r) => r.status)).toEqual(["sent", "sent", "pending", "pending"]);
  });

  it("a signal that is never aborted changes nothing", async () => {
    const transport = new FakeTransport();
    const result = await drain({ transport, signal: new AbortController().signal });
    expect(result).toEqual({ ...NOTHING, sent: 4 });
    expect(transport.delivered).toEqual(SUBJECTS);
  });
});
