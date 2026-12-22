/**
 * PAY-222 part 2, PR 2 — POST /api/admin/annual-forms/w2/:year/state-id-releases:
 * the answer, the guards, the refusals, repeats, the audit event, and what
 * must never leave the database. payroll-calc-auditor, fail-first on 22d3f2b.
 * Contract and sources: pay-222-p2-pr2-harness.ts. Synthetic data only.
 *
 * Codes and counts: pay-222-part2-pr2-addendum.md sections 3.3 and 4.3
 * (2026-12-22): released = the W-2s this release takes off hold; stillHeld =
 * every W-2 of the year still on hold afterwards; a repeat finds nothing held
 * and answers 409 state_id_not_held.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanRun,
  type Env222,
  readablePii,
  run,
  setPii,
  UNREADABLE,
  withoutFederalConfig,
} from "./pay-222-harness.js";
import {
  consoleOf,
  furnishings,
  notices,
  notifiedNow,
  readyMails,
} from "./pay-222-p2-pr1-harness.js";
import {
  bootPr2,
  CA_ID,
  caRun,
  ciphertext,
  filingRow,
  held,
  holdFor,
  mails,
  NC,
  noLogin,
  nothingReleased,
  online,
  paper,
  postRelease,
  REASONS,
  release,
  releaseAudits,
  RELEASED_CA,
  releaseRows,
  resetPr2,
  sha256,
  TOO_LONG,
  typeNumber,
  yearMismatch,
} from "./pay-222-p2-pr2-harness.js";
import { statementsOf, withTxHook } from "./pay-236-harness.js";

const logs: string[] = [];
let env: Env222;
beforeAll(async () => {
  env = await bootPr2(logs);
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => resetPr2(env));

type Code = "w2_year_filed" | "w2_year_on_hold" | "state_id_not_held" | "w2_not_available";

/** The refusal is a 409 with exactly this code, and nothing was written. */
async function refused409(res: { statusCode: number; body: string }, code: Code): Promise<void> {
  expect([res.statusCode, JSON.parse(res.body)]).toEqual([409, { error: code }]);
  await nothingReleased(env);
}

describe("201: counts only", () => {
  it("one W-2 released, one with another block still held -> exactly { released: 1, stillHeld: 1 }", async () => {
    await noLogin(env, "Cal Released", [caRun()]);
    const b = await noLogin(env, "Bea Blocked", [caRun("2026-04")]);
    await setPii(env, b, { taxId: UNREADABLE });
    const res = await postRelease(env);
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toEqual({ released: 1, stillHeld: 1 });
  });

  it.each(REASONS)(
    "%s: one row with the reason and the digest of the stored ciphertext",
    async (reason) => {
      await noLogin(env, "Cal Released", [caRun()]);
      const stored = await holdFor(env, reason);
      expect(await release(env)).toEqual({ released: 1, stillHeld: 0 });
      expect(await releaseRows(env)).toEqual([
        {
          tax_year: 2026,
          state_code: "CA",
          state_id_digest: stored === null ? null : sha256(stored),
          reason,
          actor_id: env.admins.a,
        },
      ]);
    },
  );
});

describe("stillHeld counts every W-2 of the year still on hold", () => {
  it("one released, one held for another state, one for its SSN -> { released: 1, stillHeld: 2 }", async () => {
    await noLogin(env, "Cal Released", [caRun()]);
    await noLogin(env, "Nora Held", [run("2026-05", NC)]);
    const s = await noLogin(env, "Sam Held", [cleanRun()]);
    await setPii(env, s, { taxId: UNREADABLE });
    expect(await release(env)).toEqual({ released: 1, stillHeld: 2 });
  });
});

describe("who may release, and what the body may hold", () => {
  it("an employee gets 403 and an anonymous caller 401; nothing is released", async () => {
    const e = await online(env, "Cal Online", [caRun()]);
    const asEmployee = await postRelease(env, { state: "CA" }, { headers: e.session });
    const { cookie: _cookie, ...noSession } = env.admin;
    const anonymous = await postRelease(env, { state: "CA" }, { headers: noSession });
    expect([asEmployee.statusCode, anonymous.statusCode]).toEqual([403, 401]);
    await nothingReleased(env);
  });

  it.each([
    ["lower case", { state: "ca" }],
    ["three letters", { state: "CAL" }],
    ["empty", { state: "" }],
    ["missing", {}],
    ["a number", { state: 6 }],
    ["a list", { state: ["CA"] }],
  ])("a bad state code (%s) -> 400, nothing released", async (_name, body) => {
    await noLogin(env, "Cal Held", [caRun()]);
    const res = await postRelease(env, body);
    expect([res.statusCode, res.json().error]).toEqual([400, "invalid_body"]);
    await nothingReleased(env);
  });

  it("a bad year -> 400, nothing released", async () => {
    await noLogin(env, "Cal Held", [caRun()]);
    const res = await postRelease(env, { state: "CA" }, { year: "20x6" });
    expect([res.statusCode, res.json().error]).toEqual([400, "invalid_year"]);
    await nothingReleased(env);
  });
});

describe("409: not releasable, nothing written", () => {
  it("(e) before January 1 in the company time zone; the same instant is allowed where it is January 1", async () => {
    await noLogin(env, "Cal Held", [caRun()]);
    const back = Date.now();
    // 23:30 UTC on December 31: December 31 in Chicago, January 1 in Madrid.
    vi.setSystemTime(new Date("2026-12-31T23:30:00Z"));
    try {
      env.t.config.appTz = "America/Chicago";
      await refused409(await postRelease(env), "w2_not_available");
      env.t.config.appTz = "Europe/Madrid";
      expect((await postRelease(env)).statusCode).toBe(201);
    } finally {
      vi.setSystemTime(new Date(back));
    }
  });

  it("(b) tax year 2025", async () => {
    await noLogin(env, "Old Year", [run("2025-03", caRun().state)]);
    await refused409(await postRelease(env, { state: "CA" }, { year: 2025 }), "state_id_not_held");
  });

  it("the W-2/W-3 is marked filed", async () => {
    await noLogin(env, "Cal Held", [caRun()]);
    await filingRow(env, 2026, "filed");
    await refused409(await postRelease(env), "w2_year_filed");
  });

  it("the W-2/W-3 is marked filed while the release waits for the filing lock", async () => {
    await noLogin(env, "Cal Held", [caRun()]);
    await filingRow(env);
    let done = false;
    const res = await withTxHook(
      env as never,
      async ({ n, run: sql }) => {
        if (n !== 1 || done) return;
        done = true;
        await sql("UPDATE tax_filings SET status = 'filed', filed_on = '2027-01-04'");
      },
      () => postRelease(env),
    );
    await refused409(res, "w2_year_filed");
    expect(done).toBe(true);
  });

  it("nothing is held for that state: no line in it, a number on file, or no tax withheld", async () => {
    await noLogin(env, "Cal Held", [caRun()]);
    await refused409(await postRelease(env, { state: "NC" }), "state_id_not_held");
    await typeNumber(env);
    await refused409(await postRelease(env), "state_id_not_held");
    await resetPr2(env);
    await noLogin(env, "Zero Tax", [run("2026-03", caRun().state, 0)]);
    await refused409(await postRelease(env), "state_id_not_held");
  });

  it("C1: a year-level reason stands (state tax does not match the issued runs)", async () => {
    const a = await noLogin(env, "Cal Held", [caRun()]);
    await yearMismatch(env);
    await refused409(await postRelease(env), "w2_year_on_hold");
    expect(await held(env, a)).toEqual([true, ["block missing_state_id CA"]]);
  });

  it("C1: a year-level reason stands (no federal tax settings for the year)", async () => {
    await noLogin(env, "Cal Held", [caRun()]);
    const res = await withoutFederalConfig(env, 2026, () => postRelease(env));
    await refused409(res, "w2_year_on_hold");
  });
});

describe("(c) repeats", () => {
  it("a second release writes nothing: one row, one audit event", async () => {
    await noLogin(env, "Cal Held", [caRun()]);
    await release(env);
    const again = await postRelease(env);
    expect([again.statusCode, again.json()]).toEqual([409, { error: "state_id_not_held" }]);
    expect([(await releaseRows(env)).length, (await releaseAudits(env)).length]).toEqual([1, 1]);
  });

  it("two at the same time: one row, one audit event, one ready mail", async () => {
    const a = await online(env, "Cal Online", [caRun()]);
    const both = await Promise.all([postRelease(env), postRelease(env)]);
    expect(both.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    expect([(await releaseRows(env)).length, (await releaseAudits(env)).length]).toEqual([1, 1]);
    expect(await readyMails(env, a.userId)).toBe(1);
  });

  it("the row and the audit event are written in one transaction, after the filing lock", async () => {
    await noLogin(env, "Cal Held", [caRun()]);
    const sql = await statementsOf(env as never, () => release(env));
    const at = (re: RegExp) => sql.findIndex((s) => re.test(s));
    const row = at(/insert into "?w2_state_id_releases/i);
    const audit = at(/insert into "?audit_events/i);
    expect({ row: row > 0, audit: audit > 0 }).toEqual({ row: true, audit: true });
  });

  it("the audit event fails -> no release row either", async () => {
    await noLogin(env, "Cal Held", [caRun()]);
    await env.t.pglite.exec(`
      CREATE OR REPLACE FUNCTION pr2_fail() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'pr2 synthetic failure'; END $$;
      CREATE TRIGGER pr2_fail BEFORE INSERT ON audit_events
        FOR EACH ROW WHEN (NEW.action = 'w2.state_id_release') EXECUTE FUNCTION pr2_fail();`);
    try {
      expect((await postRelease(env)).statusCode).toBe(500);
    } finally {
      await env.t.pglite.exec("DROP TRIGGER pr2_fail ON audit_events");
    }
    await nothingReleased(env);
  });
});

describe("the notice step right after the release", () => {
  it("the released online employee is mailed once; the next ticks send no second mail; the year is then notified", async () => {
    const a = await online(env, "Cal Online", [caRun()]);
    await notices(env.deps);
    expect(await readyMails(env, a.userId)).toBe(0);
    await release(env);
    expect(await readyMails(env, a.userId)).toBe(1);
    expect(await furnishings(env)).toEqual([[a.employeeId, "portal_notice"]]);
    await notices(env.deps, "2027-01-06");
    await notices(env.deps, "2027-01-07");
    expect(await readyMails(env, a.userId)).toBe(1);
    expect(await notifiedNow(env)).toEqual([2026]);
  });

  it("an employee still held gets no mail and the year stays un-notified; one already mailed is not mailed again", async () => {
    const clean = await online(env, "Tex Clean", [cleanRun()]);
    const cal = await online(env, "Cal Online", [caRun()]);
    const nora = await online(env, "Nora Held", [run("2026-05", NC)]);
    await notices(env.deps);
    await release(env);
    expect([
      await readyMails(env, clean.userId),
      await readyMails(env, cal.userId),
      await readyMails(env, nora.userId),
    ]).toEqual([1, 1, 0]);
    expect(await notifiedNow(env)).toEqual([]);
  });

  it("C5: a released employee who gets paper gets the courtesy mail and no portal_notice row", async () => {
    const p = await paper(env, "Pat Paper", [caRun()]);
    await release(env);
    const sent = await mails(env, p.userId, "w2_available");
    expect(sent.length).toBe(1);
    expect(sent[0]?.subject).not.toContain("IMPORTANT");
    expect(await furnishings(env)).toEqual([]);
    await notices(env.deps, "2027-01-06");
    expect((await mails(env, p.userId, "w2_available")).length).toBe(1);
  });

  it("the mail cannot be queued -> the release stands (201); the next tick sends it", async () => {
    const a = await online(env, "Cal Online", [caRun()]);
    await env.t.pglite.exec(`
      CREATE OR REPLACE FUNCTION pr2_mail_fail() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'pr2 synthetic failure'; END $$;
      CREATE TRIGGER pr2_mail_fail BEFORE INSERT ON email_outbox
        FOR EACH ROW EXECUTE FUNCTION pr2_mail_fail();`);
    let lines: string[] = [];
    try {
      lines = await consoleOf(() => release(env));
    } finally {
      await env.t.pglite.exec("DROP TRIGGER pr2_mail_fail ON email_outbox");
    }
    expect((await releaseRows(env)).length).toBe(1);
    expect(lines.join("\n")).not.toMatch(/Cal Online|synthetic failure/);
    await notices(env.deps, "2027-01-06");
    expect(await readyMails(env, a.userId)).toBe(1);
  });
});

describe("audit event and leaks", () => {
  it.each(REASONS)("%s: exact entity, id and payload", async (reason) => {
    await noLogin(env, "Cal Released", [caRun()]);
    const b = await noLogin(env, "Bea Blocked", [caRun("2026-04")]);
    await setPii(env, b, { address: UNREADABLE });
    await holdFor(env, reason);
    await release(env);
    expect(await releaseAudits(env)).toEqual([
      {
        actor_id: env.admins.a,
        action: "w2.state_id_release",
        entity: "w2_year",
        entity_id: "2026:CA",
        before: null,
        after: { reason, released: 1, stillHeld: 1 },
      },
    ]);
  });

  it.each(REASONS)(
    "%s: no number, ciphertext, digest, mask or name in the response, the audit event or the logs",
    async (reason) => {
      const a = await online(env, "Cal Secretname", [caRun()]);
      await readablePii(env, a.employeeId);
      const stored = await holdFor(env, reason);
      const from = logs.length;
      let body = "";
      const lines = await consoleOf(async () => {
        const res = await postRelease(env);
        expect(res.statusCode, res.body).toBe(201);
        body = res.body;
        await postRelease(env); // the repeat may refuse: its body and log count too
      });
      const captured = logs.slice(from).join("");
      expect(captured).toContain("/state-id-releases"); // the log really is captured
      const all = [body, JSON.stringify(await releaseAudits(env)), captured, ...lines].join("\n");
      const secrets = [
        "Secretname",
        TOO_LONG,
        TOO_LONG.slice(-4),
        ...(stored ? [stored, sha256(stored)] : []),
      ];
      expect(secrets.filter((s) => (s.length > 4 ? all : body).includes(s))).toEqual([]);
      expect(body).not.toMatch(/[0-9a-f]{64}|•|\*{2}/i);
      expect(JSON.stringify(await releaseAudits(env))).not.toMatch(/[0-9a-f]{64}|•|\*{2}/i);
    },
  );
});

describe("a number typed after the release", () => {
  it("the row stays as written; a release of a new bad number is a second row with its own digest", async () => {
    const a = await noLogin(env, "Cal Released", [caRun()]);
    await release(env);
    await typeNumber(env, CA_ID);
    expect(await held(env, a)).toEqual([false, []]);
    await holdFor(env, "state_id_too_long");
    const digest = sha256(await ciphertext(env));
    await release(env);
    expect((await releaseRows(env)).map((r) => [r.reason, r.state_id_digest])).toEqual([
      ["missing_state_id", null],
      ["state_id_too_long", digest],
    ]);
    expect(await held(env, a)).toEqual([false, [RELEASED_CA]]);
    expect((await releaseAudits(env)).length).toBe(2);
  });
});
