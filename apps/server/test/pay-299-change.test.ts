/**
 * PAY-299 PR 1 — W-2s already given out, after the EIN was changed: hash, CORRECTED
 * copies, mails, flags, the versions list and what each PDF prints. The
 * change itself is written as the spec's changeEin leaves it
 * (pay-299-harness.ts). SME acceptance cases 1, 3 and 6, scenario classes a,
 * b, c, d and g. payroll-calc-auditor, fail-first on 5fa4e21; the implementer
 * may not edit this file. Synthetic data only. "guard:" = green before too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { company, employees } from "@payroll/db";
import { eq } from "drizzle-orm";
import { cleanRun, corruptEin, type Env222, run } from "./pay-222-harness.js";
import { consoleOf } from "./pay-222-p2-pr1-harness.js";
import {
  bootPr2,
  CA_ID,
  caRun,
  ciphertext,
  copyD,
  filingRow,
  held,
  mails,
  markFiled,
  noLogin,
  online,
  openFiling,
  packet,
  paper,
  pdf,
  type Person,
  release,
  RELEASED_CA,
  removeNumber,
  sha256,
  typeNumber,
  w2Row,
  w3Url,
} from "./pay-222-p2-pr2-harness.js";
import {
  expFrozen,
  frozenRows,
  type Ids,
  insertFrozen,
  insertRawFurnishing,
  pageStrings,
} from "./pay-223-harness.js";
import { sealed } from "./pay-291-harness.js";
import {
  changeEin,
  companyEin,
  copies,
  daily,
  digits,
  EIN_A,
  EIN_B,
  EIN_C,
  einHash,
  givePaper,
  hashOf,
  myW2,
  newestFrozen,
  NOT_ENCRYPTED,
  owed,
  reset299,
  shownAt,
  showing,
  storeCompanyEin,
  storeEinRows,
  versionD,
} from "./pay-299-harness.js";
import { insertRuns, setEin, voidRun } from "./w2-state-harness.js";
import { type FxRun, st } from "./w2-state-oracle.js";

const logs: string[] = [];
let env: Env222;
beforeAll(async () => {
  env = await bootPr2(logs);
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset299(env));

const ON_DEFAULT: Ids = { NY: { source: "ein_default" }, IL: { source: "ein_default" } };
const NY = [run("2026-03", st("NY"))];
/** No state line: only box b can change. */
const PLAIN = [cleanRun()];
const D = { box15: true };
const changed = async (p: { userId: string }) => (await mails(env, p.userId, "w2_changed")).length;

interface Given {
  onl: Person;
  pap: Omit<Person, "session">;
}
/** One W-2 given online and one on paper, both with the EIN on file now. */
async function giveOut(runs: readonly FxRun[] = NY): Promise<Given> {
  const onl = await online(env, "Olga Online", runs);
  const pap = await paper(env, "Pat Paper", runs);
  await daily(env);
  await givePaper(env, pap.employeeId);
  return { onl, pap };
}
const notice = (id: number, corrected: boolean, runs: readonly FxRun[], ct: string | null) => [
  "portal_notice",
  corrected,
  einHash(id, runs, ct, { ids: ON_DEFAULT }),
];
/** Rows, "changed" mails and the flag of the two employees. */
const reached = async ({ onl, pap }: Given) => ({
  online: [
    (await copies(env, onl.employeeId)).length,
    await changed(onl),
    await owed(env, onl.employeeId),
  ],
  paper: [
    (await copies(env, pap.employeeId)).length,
    await changed(pap),
    await owed(env, pap.employeeId),
  ],
});
const NOTHING = { online: [1, 0, false], paper: [1, 0, false] };

describe("case 1: the EIN was typed wrong", () => {
  it.each([
    ["New York, on the EIN default", NY, true],
    ["Illinois, on the EIN default", [run("2026-03", st("IL"))], true],
    ["no state line", PLAIN, false],
  ] as const)(
    "%s: online and paper copies are corrected, the employee without a copy gets a plain one, all with the new EIN; a second daily step adds nothing",
    async (_n, runs, box15) => {
      const g = await giveOut(runs);
      const { onl, pap } = g;
      const nell = await noLogin(env, "Nell New", runs);
      const ct = await changeEin(env, EIN_B);
      expect([await owed(env, onl.employeeId), await owed(env, pap.employeeId)]).toEqual([
        true,
        true,
      ]);
      expect(await owed(env, nell)).toBe(false);

      await daily(env);
      await daily(env);
      expect(await copies(env, onl.employeeId)).toEqual([
        notice(onl.employeeId, false, runs, null),
        notice(onl.employeeId, true, runs, ct),
      ]);
      expect((await newestFrozen(env, onl.employeeId)).einDigest).toBe(sha256(ct));
      expect(await reached(g)).toEqual({ online: [2, 1, false], paper: [1, 1, true] });
      expect(await copies(env, nell)).toEqual([]);

      const corrected = showing(EIN_B, { box15, corrected: true });
      expect(await shownAt(env, myW2(), onl.session)).toEqual(corrected);
      expect(await shownAt(env, packet(pap.employeeId))).toEqual(corrected);
      expect(await shownAt(env, packet(nell))).toEqual(showing(EIN_B, { box15 }));
      await givePaper(env, pap.employeeId);
      expect(await owed(env, pap.employeeId)).toBe(false);
      expect((await copies(env, pap.employeeId)).slice(1).map(([m, c]) => [m, c])).toEqual([
        ["admin_print", true],
        ["paper_handed", true],
      ]);
    },
  );
});

describe("case 6: earlier versions", () => {
  it("each version prints the EIN it was given with, in box b and on the New York line; only the second is marked", async () => {
    const { onl, pap } = await giveOut();
    await changeEin(env, EIN_B);
    await daily(env);
    await shownAt(env, packet(pap.employeeId));
    const first = showing(EIN_A, D);
    const second = showing(EIN_B, D);
    expect(await shownAt(env, myW2(1), onl.session)).toEqual(first);
    expect(await shownAt(env, myW2(2), onl.session)).toEqual({ ...second, corrected: true });
    // Copy D is never marked.
    for (const { employeeId } of [onl, pap]) {
      expect(await shownAt(env, versionD(employeeId, 1))).toEqual(first);
      expect(await shownAt(env, versionD(employeeId, 2))).toEqual(second);
      const versions = (await w2Row(env, employeeId)).versions as Record<string, unknown>[];
      expect(versions.map((v) => [v.version, v.kind, v.current, v.frozen])).toEqual([
        [1, "original", false, true],
        [2, "corrected", true, true],
      ]);
    }
  });

  it("the EIN on file can't be read any more: the W-2 is on hold, the versions still print theirs", async () => {
    const { onl } = await giveOut();
    await changeEin(env, EIN_B);
    await daily(env);
    await corruptEin(env);
    const [blocked, issues] = await held(env, onl.employeeId);
    expect([blocked, issues.filter((i) => i.startsWith("block"))]).toEqual([
      true,
      ["block ein_unreadable -"],
    ]);
    expect((await pdf(env, packet(onl.employeeId))).statusCode).toBe(409);
    expect(await shownAt(env, versionD(onl.employeeId, 1))).toEqual(showing(EIN_A, D));
    expect(await shownAt(env, versionD(onl.employeeId, 2))).toEqual(showing(EIN_B, D));
  });

  it.each([
    ["names an EIN nobody has", "f".repeat(64)],
    ["is not a digest", "not a digest"],
  ])(
    "guard: a version whose digest %s is refused: 409 for the employee and the admin, nothing of it logged",
    async (_n, einDigest) => {
      const p = await online(env, "Una Known", NY);
      const figures = { ...expFrozen(NY, 2026, ON_DEFAULT), einDigest };
      const row = {
        employeeId: p.employeeId,
        taxYear: 2026,
        version: 2,
        hash: hashOf(p.employeeId, 2026, figures),
      };
      await insertFrozen(env as never, { ...row, figures, box15: null });
      await insertRawFurnishing(env as never, row);
      const printed = await consoleOf(async () => {
        const mine = await pdf(env, myW2(1), p.session);
        expect([mine.statusCode, mine.json()]).toEqual([409, { error: "w2_not_available" }]);
        const admin = await pdf(env, versionD(p.employeeId, 1));
        expect([admin.statusCode, admin.json()]).toEqual([409, { error: "w2_version_unreadable" }]);
      });
      expect(printed.join("\n")).not.toMatch(/[0-9a-f]{64}|not a digest|enc:v1:/);
    },
  );
});

describe("(a) the EIN changes partway", () => {
  it("case 3: A to B to A after the daily step: whoever got B is corrected to A, whoever kept A is left alone", async () => {
    const g = await giveOut();
    const { onl } = g;
    const bea = await noLogin(env, "Bea First", NY);
    const ct = await changeEin(env, EIN_B);
    await daily(env);
    await givePaper(env, bea); // her first W-2, with B
    expect(await copies(env, bea)).toEqual([
      ["paper_handed", false, einHash(bea, NY, ct, { ids: ON_DEFAULT })],
    ]);
    await changeEin(env, EIN_A);
    await daily(env);
    await daily(env);
    const id = onl.employeeId;
    expect(await copies(env, id)).toEqual([
      notice(id, false, NY, null),
      notice(id, true, NY, ct),
      notice(id, true, NY, null),
    ]);
    // The paper copy with A was never replaced, so nothing is owed any more.
    expect(await reached(g)).toEqual({ online: [3, 2, false], paper: [1, 1, false] });
    expect(await owed(env, bea)).toBe(true);
    expect(await shownAt(env, packet(bea))).toEqual(showing(EIN_A, { ...D, corrected: true }));
    expect(await shownAt(env, versionD(bea, 1))).toEqual(showing(EIN_B, D));
    expect(await shownAt(env, myW2(), onl.session)).toEqual(
      showing(EIN_A, { ...D, corrected: true }),
    );
    expect((await frozenRows(env as never, id)).length).toBe(2);
  });

  it("guard: A to B to A before the daily step: nothing is sent", async () => {
    const g = await giveOut();
    const before = await companyEin(env);
    await changeEin(env, EIN_B);
    await changeEin(env, EIN_A);
    expect(await companyEin(env)).toBe(before);
    await daily(env);
    expect(await reached(g)).toEqual(NOTHING);
  });

  it("A to B to C to B: C and back before the daily step sends nothing more; after it, one copy each way", async () => {
    const g = await giveOut();
    const id = g.onl.employeeId;
    const b = await changeEin(env, EIN_B);
    await daily(env);
    await changeEin(env, EIN_C);
    expect(await changeEin(env, EIN_B)).toBe(b);
    await daily(env);
    expect((await reached(g)).online).toEqual([2, 1, false]);
    const c = await changeEin(env, EIN_C);
    await daily(env);
    await changeEin(env, EIN_B);
    await daily(env);
    expect(await copies(env, id)).toEqual([
      notice(id, false, NY, null),
      notice(id, true, NY, b),
      notice(id, true, NY, c),
      notice(id, true, NY, b),
    ]);
    for (const [n, ein] of [
      [1, EIN_A],
      [2, EIN_B],
      [3, EIN_C],
    ] as const) {
      expect(await shownAt(env, versionD(id, n))).toEqual(showing(ein, D));
    }
  });

  it("no EIN when the W-2s went out, then one is added: corrected; the first version keeps box b blank", async () => {
    await setEin(env, null);
    const g = await giveOut(PLAIN);
    expect(await shownAt(env, versionD(g.onl.employeeId, 1))).toEqual(showing(null));
    const ct = await changeEin(env, EIN_A);
    await daily(env);
    expect((await copies(env, g.onl.employeeId)).at(-1)).toEqual(
      notice(g.onl.employeeId, true, PLAIN, ct),
    );
    expect(await reached(g)).toEqual({ online: [2, 1, false], paper: [1, 1, true] });
    expect(await shownAt(env, versionD(g.onl.employeeId, 1))).toEqual(showing(null));
    expect(await shownAt(env, myW2(1), g.onl.session)).toEqual(showing(null));
    expect(await shownAt(env, myW2(), g.onl.session)).toEqual(showing(EIN_A, { corrected: true }));
  });

  it("guard: no EIN and no W-2 given, then one is added: first W-2s are plain", async () => {
    await setEin(env, null);
    const nell = await noLogin(env, "Nell New", PLAIN);
    const ct = await changeEin(env, EIN_A);
    await daily(env);
    expect(await shownAt(env, packet(nell))).toEqual(showing(EIN_A));
    // The original is "none" (PR 2, ruling 13), so the added EIN has a digest.
    expect(await copies(env, nell)).toEqual([["admin_print", false, einHash(nell, PLAIN, ct)]]);
    await daily(env);
    expect(await owed(env, nell)).toBe(false);
  });

  it("the EIN can't be read and is typed again: nothing is sent while on hold, then all are corrected; the first version is refused", async () => {
    const g = await giveOut();
    await corruptEin(env);
    await daily(env);
    expect(await reached(g)).toEqual(NOTHING);
    const ct = await changeEin(env, EIN_A);
    await daily(env);
    expect((await copies(env, g.onl.employeeId)).at(-1)).toEqual(
      notice(g.onl.employeeId, true, NY, ct),
    );
    expect(await reached(g)).toEqual({ online: [2, 1, false], paper: [1, 1, true] });
    const mine = await pdf(env, myW2(1), g.onl.session);
    expect([mine.statusCode, mine.json()]).toEqual([409, { error: "w2_not_available" }]);
    const admin = await pdf(env, versionD(g.pap.employeeId, 1));
    expect([admin.statusCode, admin.json()]).toEqual([409, { error: "w2_version_unreadable" }]);
    expect(await shownAt(env, versionD(g.onl.employeeId, 2))).toEqual(showing(EIN_A, D));
  });

  it("the EIN can't be read, and the number typed is one already stored: the copies stand", async () => {
    const g = await giveOut();
    const b = await changeEin(env, EIN_B);
    await daily(env);
    await givePaper(env, g.pap.employeeId);
    await corruptEin(env);
    await daily(env);
    expect(await changeEin(env, EIN_B)).toBe(b);
    await daily(env);
    expect(await reached(g)).toEqual({ online: [2, 1, false], paper: [2, 1, false] });
    expect((await copies(env, g.pap.employeeId)).at(-1)).toEqual([
      "paper_handed",
      true,
      einHash(g.pap.employeeId, NY, b, { ids: ON_DEFAULT }),
    ]);
  });
});

describe("(b) data from the previous release", () => {
  it("2025 (v1) and 2026 (v2) copies given without a digest: both years are corrected, and the first versions keep the old EIN", async () => {
    const runs = [run("2025-03", st("NY")), ...NY];
    const pap = await paper(env, "Pat Paper", runs);
    const id = pap.employeeId;
    for (const year of [2025, 2026]) {
      const row = {
        employeeId: id,
        taxYear: year,
        hash: einHash(id, runs, null, { year, ids: ON_DEFAULT }),
      };
      const figures = expFrozen(runs, year, ON_DEFAULT);
      await insertFrozen(env as never, { ...row, version: year - 2024, figures, box15: null });
      await insertRawFurnishing(env as never, { ...row, method: "paper_handed" });
    }
    await daily(env);
    expect([await owed(env, id, 2025), await owed(env, id, 2026)]).toEqual([false, false]);
    const ct = await changeEin(env, EIN_B);
    await daily(env);
    await daily(env);
    expect(await changed(pap)).toBe(2); // one courtesy mail a year
    for (const year of [2025, 2026]) {
      const box15 = year === 2026;
      expect(await owed(env, id, year)).toBe(true);
      expect(await shownAt(env, packet(id, year))).toEqual(
        showing(EIN_B, { box15, corrected: true }),
      );
      expect((await copies(env, id, year)).at(-1)).toEqual([
        "admin_print",
        true,
        einHash(id, runs, ct, { year, ids: ON_DEFAULT }),
      ]);
      expect((await newestFrozen(env, id, year)).einDigest).toBe(sha256(ct));
      expect(await shownAt(env, versionD(id, 1, year))).toEqual(showing(EIN_A, { box15 }));
      expect(await shownAt(env, versionD(id, 2, year))).toEqual(showing(EIN_B, { box15 }));
    }
  });

  it("an EIN stored in plain text: the copies stand until the change, then are corrected; the first version keeps the old one", async () => {
    await storeCompanyEin(env, EIN_A);
    const g = await giveOut();
    expect((await copies(env, g.onl.employeeId))[0]).toEqual(
      notice(g.onl.employeeId, false, NY, null),
    );
    await daily(env);
    expect(await reached(g)).toEqual(NOTHING);
    await changeEin(env, EIN_B);
    await daily(env);
    expect(await reached(g)).toEqual({ online: [2, 1, false], paper: [1, 1, true] });
    expect(await shownAt(env, versionD(g.onl.employeeId, 1))).toEqual(showing(EIN_A, D));
  });

  it("an EIN saved by the previous image during a rollback, not in w2_eins: used, corrected, and still known after the next change", async () => {
    const g = await giveOut();
    const id = g.onl.employeeId;
    const b = await changeEin(env, EIN_B);
    await daily(env);
    const c = sealed(env as never, EIN_C);
    await storeCompanyEin(env, c); // the previous image writes company.ein only
    await daily(env);
    expect((await copies(env, id)).slice(1)).toEqual([
      notice(id, true, NY, b),
      notice(id, true, NY, c),
    ]);
    expect(await shownAt(env, myW2(), g.onl.session)).toEqual(
      showing(EIN_C, { ...D, corrected: true }),
    );
    await changeEin(env, EIN_B);
    expect(await shownAt(env, versionD(id, 3))).toEqual(showing(EIN_C, D));
  });

  it("copies whose frozen figures are gone: the gap sweep freezes the current one with its digest", async () => {
    const { onl } = await giveOut();
    const ct = await changeEin(env, EIN_B);
    await daily(env);
    await env.t.pglite.exec("TRUNCATE w2_furnished_figures");
    await consoleOf(() => daily(env));
    const rows = await frozenRows(env as never, onl.employeeId);
    expect(rows.map((r) => [r.source, r.boxes_hash, r.figures])).toEqual([
      [
        "reconstructed",
        einHash(onl.employeeId, NY, ct, { ids: ON_DEFAULT }),
        { ...expFrozen(NY, 2026, ON_DEFAULT), einDigest: sha256(ct) },
      ],
    ]);
  });
});

describe("(b) the EIN on file is not in the encrypted format after a change", () => {
  /** Rows of every table that keeps a W-2, a digest or a mail. */
  const kept = async () => {
    const out: string[] = [];
    for (const t of [
      "w2_furnishings",
      "w2_furnished_figures",
      "w2_filed_figures",
      ...(await tableOf("w2_eins")),
      "email_outbox",
    ]) {
      out.push(JSON.stringify((await env.t.pglite.query(`SELECT * FROM ${t} ORDER BY id`)).rows));
    }
    return out;
  };
  const tableOf = async (t: string) => {
    const sql = "SELECT to_regclass($1)::text AS t";
    const { rows } = await env.t.pglite.query<{ t: string | null }>(sql, [`public.${t}`]);
    return rows[0]?.t ? [t] : [];
  };

  it.each(NOT_ENCRYPTED)(
    "%s: open years are on hold, every PDF and record is refused, nothing is written or digested, earlier versions still print",
    async (_n, value) => {
      const g = await giveOut([run("2025-03", st("NY")), ...NY]);
      const [onl, pap] = [g.onl.employeeId, g.pap.employeeId];
      await givePaper(env, pap, 2025);
      const nell = await noLogin(env, "Nell New", NY);
      await changeEin(env, EIN_B);
      await daily(env);
      const b = (await companyEin(env)) as string;
      const filing = await filingId();
      await storeCompanyEin(env, value);
      const before = await kept();

      for (const [id, year] of [
        [onl, 2026],
        [pap, 2025],
        [pap, 2026],
        [nell, 2026],
      ] as const) {
        const row = await w2Row(env, id, year);
        const issues = row.issues as { code: string; severity: string }[];
        const blocks = issues.filter((i) => i.severity === "block").map((i) => i.code);
        expect([id, year, row.blocked, blocks]).toEqual([id, year, true, ["ein_unreadable"]]);
        expect([row.corrected, row.correctionToFurnish]).toEqual([false, false]);
        // The line keeps its source: the W-2 is held for the EIN, not for a state number.
        const sources = (row.stateLines as { stateIdSource: unknown }[]).map(
          (l) => l.stateIdSource,
        );
        expect(sources).toEqual(year < 2026 ? [] : ["ein_default"]);
        for (const url of [packet(id, year), copyD(id, year), w3Url(year)]) {
          const res = await pdf(env, url);
          expect([url, res.statusCode, res.json()]).toEqual([
            url,
            409,
            { error: "w2_not_ready", issues: ["ein_unreadable"] },
          ]);
        }
        const given = await env.t.app.inject({
          method: "POST",
          url: `/api/admin/annual-forms/w2/${id}/furnished-on-paper?year=${year}`,
          headers: env.admin,
        });
        expect(given.statusCode).toBe(409);
      }
      expect((await pdf(env, myW2(), g.onl.session)).statusCode).toBe(409);
      expect((await markFiled(env, filing)).statusCode).toBe(409);

      expect(await shownAt(env, versionD(onl, 1))).toEqual(showing(EIN_A, D));
      expect(await shownAt(env, versionD(onl, 2))).toEqual(showing(EIN_B, D));
      expect(await shownAt(env, myW2(1), g.onl.session)).toEqual(showing(EIN_A, D));
      expect(await shownAt(env, myW2(2), g.onl.session)).toEqual(
        showing(EIN_B, { ...D, corrected: true }),
      );
      expect(await shownAt(env, versionD(pap, 1, 2025))).toEqual(showing(EIN_A));

      const mailed =
        "SELECT 1 FROM email_outbox WHERE event_type IN ('w2_changed', 'w2_available')";
      const count = async () => (await env.t.pglite.query(mailed)).rows.length;
      const n = await count();
      await daily(env);
      expect(await count()).toBe(n);
      const after = await kept();
      // Only an admin warning about the hold may be added to the outbox.
      expect(after.slice(0, -1)).toEqual(before.slice(0, -1));
      expect(after.join()).not.toContain(sha256(value));

      // The stored EIN is back: the copies stand as they were.
      await storeCompanyEin(env, b);
      await daily(env);
      expect((await copies(env, onl)).length).toBe(2);
      expect([await owed(env, onl), await owed(env, pap)]).toEqual([false, true]);
    },
  );

  /** The open 2026 W-2/W-3 (the daily step may have made it). */
  async function filingId(): Promise<number> {
    const { rows } = await env.t.pglite.query<{ id: number }>(
      "SELECT id FROM tax_filings WHERE form_type = 'w2_w3' AND year = 2026",
    );
    return rows[0]?.id ?? filingRow(env);
  }
});

describe("(d) amounts and the EIN change before one daily step", () => {
  const more = run("2026-06", st("NY"), 2_500, { grossCents: 100_000 });

  it("a run is added: one corrected copy with both", async () => {
    const g = await giveOut();
    const id = g.onl.employeeId;
    await insertRuns(env, id, [more]);
    const ct = await changeEin(env, EIN_B);
    await daily(env);
    await daily(env);
    expect(await copies(env, id)).toEqual([
      notice(id, false, NY, null),
      notice(id, true, [...NY, more], ct),
    ]);
    expect(await changed(g.onl)).toBe(1);
    const res = await pdf(env, myW2(), g.onl.session);
    // 5,123.47 + 1,000.00 of wages; 187.31 + 25.00 of New York tax.
    expect((await pageStrings(res.rawPayload))[0]).toEqual(
      expect.arrayContaining([EIN_B, digits(EIN_B), "6123.47", "212.31"]),
    );
  });

  it("a run is voided: one corrected copy with both", async () => {
    const onl = await online(env, "Olga Online", NY);
    const [extra] = await insertRuns(env, onl.employeeId, [more]);
    await daily(env);
    await voidRun(env, extra?.id as number);
    const ct = await changeEin(env, EIN_B);
    await daily(env);
    const id = onl.employeeId;
    expect(await copies(env, id)).toEqual([
      notice(id, false, [...NY, more], null),
      notice(id, true, NY, ct),
    ]);
    expect(await changed(onl)).toBe(1);
  });
});

describe("(g) several states and state account numbers", () => {
  it("Illinois on the default and New York with a number: only the Illinois line follows the EIN", async () => {
    const NY_NUMBER = "987654321";
    const runs = [run("2026-03", st("IL")), run("2026-05", st("NY"))];
    await typeNumber(env, NY_NUMBER, "NY");
    const onl = await online(env, "Olga Online", runs);
    await daily(env);
    const ids: Ids = {
      IL: { source: "ein_default" },
      NY: { source: "entered", ct: await ciphertext(env, "NY") },
    };
    const ct = await changeEin(env, EIN_B);
    await daily(env);
    const id = onl.employeeId;
    expect(await copies(env, id)).toEqual([
      ["portal_notice", false, einHash(id, runs, null, { ids })],
      ["portal_notice", true, einHash(id, runs, ct, { ids })],
    ]);
    for (const [n, ein] of [
      [1, EIN_A],
      [2, EIN_B],
    ] as const) {
      const res = await pdf(env, versionD(id, n));
      const [page] = await pageStrings(res.rawPayload);
      const at = page?.indexOf("IL") as number;
      expect(page?.slice(at, at + 4)).toEqual(["IL", digits(ein), "NY", NY_NUMBER]);
      expect(page).toContain(ein);
    }
  });

  it("guard: a number equal to the old EIN, typed for a state, stays as typed", async () => {
    await typeNumber(env, digits(EIN_A), "NC");
    const runs = [run("2026-03", st("NC"))];
    const id = await noLogin(env, "Enn Tered", runs);
    await changeEin(env, EIN_B);
    const res = await pdf(env, packet(id));
    expect((await pageStrings(res.rawPayload))[0]).toEqual(
      expect.arrayContaining([EIN_B, "NC", digits(EIN_A)]),
    );
  });

  /** California with a number and New York on the default, given; then the number is removed and released. */
  const MIX = [caRun(), run("2026-05", st("NY"))];
  async function releasedHolder() {
    await typeNumber(env);
    const ids: Ids = {
      CA: { source: "entered", ct: await ciphertext(env) },
      NY: { source: "ein_default" },
    };
    const onl = await online(env, "Holly Holder", MIX);
    await daily(env);
    await removeNumber(env);
    await release(env);
    await daily(env);
    expect((await copies(env, onl.employeeId)).length).toBe(1);
    return { onl, ids };
  }

  it("number left blank, EIN unchanged: the given W-2 stays in force and prints as it was given", async () => {
    // The EIN on file is not the original here, so the copy in force carries a digest.
    await storeEinRows(env, [{ status: "recorded", ct: sealed(env as never, EIN_C) }]);
    const { onl, ids } = await releasedHolder();
    const ct = (await companyEin(env)) as string;
    expect(await copies(env, onl.employeeId)).toEqual([
      ["portal_notice", false, einHash(onl.employeeId, MIX, ct, { ids })],
    ]);
    expect(await owed(env, onl.employeeId)).toBe(false);
    const res = await pdf(env, myW2(), onl.session);
    expect((await pageStrings(res.rawPayload))[0]).toEqual(
      expect.arrayContaining([EIN_A, CA_ID, digits(EIN_A)]),
    );
  });

  it("number left blank, then the EIN changes: one corrected copy with the new EIN and the number blank; the release stays", async () => {
    const { onl, ids } = await releasedHolder();
    const id = onl.employeeId;
    const ct = await changeEin(env, EIN_B);
    expect(await owed(env, id)).toBe(true);
    await daily(env);
    await daily(env);
    expect(await copies(env, id)).toEqual([
      ["portal_notice", false, einHash(id, MIX, null, { ids })],
      ["portal_notice", true, einHash(id, MIX, ct, { ids: ON_DEFAULT })],
    ]);
    expect(await changed(onl)).toBe(1);
    const [blocked, issues] = await held(env, id);
    expect([blocked, issues.includes(RELEASED_CA)]).toEqual([false, true]);
    const res = await pdf(env, myW2(), onl.session);
    const [page] = await pageStrings(res.rawPayload);
    const at = page?.indexOf("CA") as number;
    expect(page?.slice(at, at + 3)).toEqual(["CA", "NY", digits(EIN_B)]);
    expect(await shownAt(env, myW2(1), onl.session)).toEqual(showing(EIN_A, D));
  });

  it("a W-2 on hold for its number is not corrected until the hold clears", async () => {
    await typeNumber(env);
    const onl = await online(env, "Holly Holder", MIX);
    await daily(env);
    await removeNumber(env);
    const ct = await changeEin(env, EIN_B);
    await daily(env);
    expect((await copies(env, onl.employeeId)).length).toBe(1);
    await release(env);
    await daily(env);
    expect((await copies(env, onl.employeeId)).slice(1)).toEqual([
      ["portal_notice", true, einHash(onl.employeeId, MIX, ct, { ids: ON_DEFAULT })],
    ]);
  });
});

describe("the W-3 and the other forms of an open year", () => {
  it("guard: the W-3 prints the EIN on file; its worksheet and hash do not depend on the EIN", async () => {
    await giveOut();
    await daily(env);
    const { rows } = await env.t.pglite.query<{ id: number }>(
      "SELECT id FROM tax_filings WHERE form_type = 'w2_w3' AND year = 2026",
    );
    const id = rows[0]?.id ?? (await filingRow(env));
    const before = await openFiling(env, id);
    expect(await shownAt(env, w3Url())).toEqual(showing(EIN_A, D));
    await changeEin(env, EIN_B);
    expect(await openFiling(env, id)).toMatchObject({
      worksheet: before.worksheet,
      worksheetHash: before.worksheetHash,
    });
    expect(await shownAt(env, w3Url())).toEqual(showing(EIN_B, D));
  });

  it("guard: Forms 940 and 941 keep the EIN on file", async () => {
    await changeEin(env, EIN_B);
    const { employerBlock } = await import("../src/filings/annual.js");
    expect((await employerBlock(env.t.db, env.t.config)).ein).toBe(EIN_B);
    await env.t.db.update(company).set({ ein: null });
    expect((await employerBlock(env.t.db, env.t.config)).ein).toBeNull();
  });
});

it("privacy: no EIN, ciphertext, digest or key name in an answer, a log line, a console line, a mail or an audit row", async () => {
  const from = logs.length;
  const texts: string[] = [];
  const cts: string[] = [(await companyEin(env)) as string];
  const printed = await consoleOf(async () => {
    const g = await giveOut();
    cts.push(await changeEin(env, EIN_B));
    await daily(env);
    await pdf(env, versionD(g.onl.employeeId, 1));
    await pdf(env, packet(g.pap.employeeId));
    for (const [url, headers] of [
      ["/api/admin/annual-forms/w2?year=2026", env.admin],
      ["/api/admin/company", env.admin],
      ["/api/admin/company/state-ids", env.admin],
      ["/api/admin/tax-filings?year=2026", env.admin],
      ["/api/my/w2", g.onl.session],
    ] as const) {
      const res = await env.t.app.inject({ method: "GET", url, headers });
      expect([url, res.statusCode]).toEqual([url, 200]);
      texts.push(res.body);
    }
  });
  for (const sql of [
    "SELECT before, after, entity, entity_id, action FROM audit_events",
    "SELECT subject, body_html FROM email_outbox",
  ]) {
    texts.push(JSON.stringify((await env.t.pglite.query(sql)).rows));
  }
  // Clock values are left out: their digits can contain the EIN's zeros by chance.
  const clean = (l: string) => l.replace(/"(?:time|responseTime)":[\d.e-]+/g, '"clock":0');
  texts.push(...logs.slice(from).map(clean), ...printed);
  expect(logs.length).toBeGreaterThan(from); // the log really is captured
  const secrets = [
    ...[EIN_A, EIN_B].flatMap((e) => [e, digits(e)]),
    ...cts.flatMap((ct) => [ct, sha256(ct)]),
    "einDigest",
    "w2_eins",
  ];
  const found = secrets.filter((s) => texts.some((t) => t.includes(s)));
  expect(found.map((s) => secrets.indexOf(s))).toEqual([]);
});

// Keep the employee fixture honest: the W-2s above belong to W-2 employees.
it("guard: a contractor gets nothing when the EIN changes", async () => {
  const pap = await paper(env, "Con Tractor", NY);
  await givePaper(env, pap.employeeId);
  await env.t.db
    .update(employees)
    .set({ employmentType: "1099" })
    .where(eq(employees.id, pap.employeeId));
  await changeEin(env, EIN_B);
  await daily(env);
  expect([(await copies(env, pap.employeeId)).length, await changed(pap)]).toEqual([1, 0]);
});
