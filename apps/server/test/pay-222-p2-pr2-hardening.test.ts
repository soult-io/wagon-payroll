/**
 * PAY-222 part 2, PR 2 + PR 3, review round 2: the release route's Origin
 * check, its strict body and what a failed write shows; a given W-2 whose
 * stored figures fail their hash; the texts and counts that depend on a number
 * that is blank now. Synthetic data only.
 */

import { type StateNumberGiven, stateIdHolds } from "@payroll/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  type Env222,
  hold,
  holdMail,
  run,
  visible,
  webIssues,
  withoutFederalConfig,
} from "./pay-222-harness.js";
import { consoleOf, notices } from "./pay-222-p2-pr1-harness.js";
import {
  bootPr2,
  CA_ID,
  caRun,
  holdFor,
  NC,
  noLogin,
  nothingReleased,
  online,
  type Person,
  pdf,
  postRelease,
  release,
  removeNumber,
  resetPr2,
  sha256,
  TOO_LONG,
  typeNumber,
  w2Row,
  yearMismatch,
} from "./pay-222-p2-pr2-harness.js";
import { furnRows } from "./pay-223-harness.js";
import { get, insertRuns, list } from "./w2-state-harness.js";
import { type FxRun, st } from "./w2-state-oracle.js";

const logs: string[] = [];
let env: Env222;
beforeAll(async () => {
  env = await bootPr2(logs);
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => resetPr2(env));

const furn = async (id: number) =>
  (await furnRows(env as never, id, 2026)).map((r) => [r.method, r.corrected]);
const givenNumbers = async () =>
  ((await list(env, 2026)).json as unknown as { stateNumberGiven: StateNumberGiven[] })
    .stateNumberGiven;

describe("the release route", () => {
  it.each([
    ["missing", undefined],
    ["foreign", "https://evil.example.com"],
  ])("a %s Origin -> 403, nothing released", async (_n, origin) => {
    await noLogin(env, "Cal Held", [caRun()]);
    const { origin: _own, ...session } = env.admin;
    const headers = { ...session, ...(origin === undefined ? {} : { origin }) };
    const res = await postRelease(env, { state: "CA" }, { headers });
    expect([res.statusCode, res.json().error]).toEqual([403, "csrf_origin_check_failed"]);
    await nothingReleased(env);
    // The same session with its own Origin may release.
    expect((await postRelease(env, { state: "CA" })).statusCode).toBe(201);
  });

  it("an extra key -> 400 invalid_body without its name or value, nothing released", async () => {
    await noLogin(env, "Cal Held", [caRun()]);
    const res = await postRelease(env, { state: "CA", stateIdExtra: CA_ID });
    expect([res.statusCode, res.json().error]).toEqual([400, "invalid_body"]);
    expect(res.body).not.toContain("stateIdExtra");
    expect(res.body).not.toContain(CA_ID);
    await nothingReleased(env);
  });

  it("the release row can't be written -> 500 without the digest or the query, nothing released", async () => {
    await noLogin(env, "Cal Held", [caRun()]);
    const digest = sha256((await holdFor(env, "state_id_too_long")) as string);
    await env.t.pglite.exec(`
      CREATE OR REPLACE FUNCTION pr2_release_fail() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'pr2 synthetic failure'; END $$;
      CREATE TRIGGER pr2_release_fail BEFORE INSERT ON w2_state_id_releases
        FOR EACH ROW EXECUTE FUNCTION pr2_release_fail();`);
    logs.length = 0;
    try {
      const res = await postRelease(env);
      expect(res.statusCode).toBe(500);
      const logged = logs.join("\n");
      expect(logged).toContain("ReleaseWriteError"); // the failure is logged
      for (const secret of [digest, TOO_LONG, "params:", "insert into"]) {
        expect(`${res.body}\n${logged}`).not.toContain(secret);
      }
      expect(res.body).not.toMatch(/[0-9a-f]{64}/i);
    } finally {
      await env.t.pglite.exec("DROP TRIGGER pr2_release_fail ON w2_state_id_releases");
    }
    await nothingReleased(env);
  });
});

/** The stored figures of every given W-2 no longer match their hash. */
async function damageFigures(): Promise<void> {
  await env.t.pglite.exec(`
    ALTER TABLE w2_furnished_figures DISABLE TRIGGER USER;
    UPDATE w2_furnished_figures SET figures = jsonb_set(figures, '{box1Cents}', '1');
    ALTER TABLE w2_furnished_figures ENABLE TRIGGER USER;`);
}

async function tick(): Promise<void> {
  const { reconcileW2Furnishings } = await import("../src/filings/w2-furnish.js");
  await reconcileW2Furnishings(env.deps, { today: "2027-01-06" });
  await notices(env.deps, "2027-01-06");
}

/** Given online; the California number is on file only when `numbered`. */
async function holder(runs: readonly FxRun[], numbered = true): Promise<Person> {
  if (numbered) await typeNumber(env);
  const p = await online(env, "Holly Holder", runs);
  await notices(env.deps);
  expect(await furn(p.employeeId)).toEqual([["portal_notice", false]]);
  return p;
}

const ZERO = run("2026-03", st("CA"), 0);

describe("a given W-2 whose stored figures fail their hash", () => {
  it("logs one fixed line, promises no correction, and can't be recorded as given on paper", async () => {
    const p = await holder([caRun()]);
    await removeNumber(env);
    await release(env);
    await damageFigures();
    const lines = await consoleOf(async () => {
      expect(await w2Row(env, p.employeeId)).toMatchObject({
        corrected: false,
        correctionToFurnish: false,
      });
      const res = await env.t.app.inject({
        method: "POST",
        url: `/api/admin/annual-forms/w2/${p.employeeId}/furnished-on-paper?year=2026`,
        headers: env.admin,
      });
      expect([res.statusCode, res.json().error]).toEqual([409, "w2_not_ready"]);
    });
    expect([...new Set(lines)]).toEqual([
      "[filings] W-2 given copy: frozen figures failed the integrity check",
    ]);
    expect(await furn(p.employeeId)).toEqual([["portal_notice", false]]);
  });

  it("holds the correction even when another box changed too", async () => {
    const p = await holder([caRun()]);
    await insertRuns(env, p.employeeId, [caRun("2026-06")]);
    await removeNumber(env);
    await damageFigures();
    await consoleOf(async () => {
      await release(env);
      await tick();
    });
    expect(await furn(p.employeeId)).toEqual([["portal_notice", false]]);
  });

  it("a copy that is provably today's blank W-2 is not held", async () => {
    const p = await holder([ZERO], false);
    await damageFigures();
    await consoleOf(async () => {
      const res = await pdf(env, "/api/my/w2/2026/pdf", p.session);
      expect(res.statusCode, res.body.slice(0, 80)).toBe(200);
    });
  });
});

describe("a number that is blank now", () => {
  it("a state that never had a number: another change still sends one corrected copy", async () => {
    const p = await holder([ZERO], false);
    await tick();
    expect(await furn(p.employeeId)).toEqual([["portal_notice", false]]);
    await insertRuns(env, p.employeeId, [run("2026-06", st("CA"), 0)]);
    await tick();
    await tick();
    expect(await furn(p.employeeId)).toEqual([
      ["portal_notice", false],
      ["portal_notice", true],
    ]);
  });

  it("two states, only one with tax: the page's groups and the server's count agree", async () => {
    await typeNumber(env);
    await typeNumber(env, "000000004", "NC");
    const p = await holder([caRun(), run("2026-05", NC, 0)], false);
    await removeNumber(env);
    await removeNumber(env, "NC");
    // What the page does with the list it gets.
    const groups = stateIdHolds([(await w2Row(env, p.employeeId)) as never], await givenNumbers());
    expect(groups).toEqual([
      {
        state: "CA",
        reason: "missing_state_id",
        ready: [],
        waiting: [],
        kept: [p.employeeId],
        other: [],
      },
    ]);
    expect(await release(env)).toEqual({ released: 0, stillHeld: 0 });
  });

  it("no tax withheld, number removed: the page says the given W-2 keeps the number", async () => {
    const p = await holder([ZERO]);
    expect(await givenNumbers()).toEqual([]);
    await removeNumber(env);
    expect(await givenNumbers()).toEqual([
      { state: "CA", employeeId: p.employeeId, otherChange: false },
    ]);
    const text = (await webIssues()).w2IssueText(
      { code: "missing_state_id_zero_tax", severity: "warn", state: "CA" },
      { legalName: "Holly Holder", year: 2026, kept: true } as never,
    );
    expect(text).toBe(
      "Holly Holder already has a 2026 W-2 with the California number on it, and that W-2 stays as it is. If you print it again, it still shows the number. Your own copy (Copy D) leaves it blank.",
    );
  });
});

describe("what the owner is told", () => {
  it("every W-2 of the year on hold: the number is reported, but nobody is told to print", async () => {
    await noLogin(env, "Olga Owed", [caRun()]);
    await release(env);
    await yearMismatch(env);
    await (await hold()).sendW2HoldWarnings(env.deps, { today: "2027-01-20" });
    const [mail] = await holdMail(env);
    const text = visible(mail?.bodyHtml ?? "");
    expect(text).toContain(
      "Your California account number is still missing from Olga Owed's 2026 W-2.",
    );
    expect(text).toContain("Contact support before you hand out any 2026 W-2s.");
    expect(text).not.toContain("We have no record that");
  });

  it("the count of W-2s with none on record fails: null, not 0", async () => {
    await noLogin(env, "Cal Held", [caRun()]);
    await release(env);
    await withoutFederalConfig(env, 2026, async () => {
      const res = await get(env, "/api/admin/company/state-ids");
      expect(res.json().needed).toEqual([
        {
          stateCode: "CA",
          taxYear: 2026,
          reason: "released",
          filed: false,
          releasedNoRecord: null,
        },
      ]);
    });
  });
});
