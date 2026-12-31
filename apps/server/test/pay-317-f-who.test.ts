/**
 * PAY-317 M1, tests 39 to 42 and 45 — who can get a print as filed, and why
 * somebody can't: every refusal of the contract's table 4.1, on the details
 * and on the print, and none of them writes anything.
 * Independent test author, fail-first; contract, amounts and days in
 * pay-317-harness.ts. The implementer may not edit this file. Synthetic data
 * only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setPii, UNREADABLE } from "./pay-222-harness.js";
import { caRun, typeNumber } from "./pay-222-p2-pr2-harness.js";
import {
  expFrozen,
  expHash,
  insertFrozen,
  insertRawFurnishing,
  sha256,
} from "./pay-223-harness.js";
import { hashOf } from "./pay-299-harness.js";
import {
  addRuns,
  answer,
  dailyRun,
  damageFiledRow,
  electronic,
  fileEinNotRecorded,
  fileIt,
  type Give,
  give,
  goTo,
  JUNE,
  loseFiledRows,
  MARCH,
  mark,
  notSent,
  type Person,
  print,
  voidPay,
  withdraw,
} from "./pay-316-harness.js";
import {
  ann,
  annDiffers,
  approved,
  type AsFiledEntry,
  askOf,
  boot317,
  canPrint,
  cannot,
  details,
  confirm,
  type Env317,
  errorOf,
  filedThen,
  given,
  handed,
  leaves,
  look,
  markGiven,
  NAME_NEW,
  nothing,
  offered,
  openLink,
  packetLook,
  pastGuard,
  pat,
  PEOPLE,
  printed,
  recorded,
  refusesBoth,
  request,
  type Res,
  reset317,
  said,
  SSN_NEW,
  typeSsn,
} from "./pay-317-harness.js";
import { setEin } from "./w2-state-harness.js";

let env: Env317;
beforeAll(async () => {
  env = await boot317();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset317(env));

const noSsn = (p: Person) =>
  env.t.pglite.query("UPDATE employees SET tax_id = NULL WHERE id = $1", [p.employeeId]);
/** Filed for the 8th and recorded on the 12th; `change` came on the 10th. */
const changedBeforeRecord = (p: Person, change: () => Promise<unknown>) =>
  filedThen(env, p, [JUNE], async (e) => {
    await goTo(env, 10);
    await change();
    return fileIt(e, 8);
  });
const givenFirst = (how: Give) => async () => {
  const p = await ann(env);
  await give(env, p, how);
  await filedThen(env, p);
  return p;
};

/** The error, how to get there, and what the list says; undefined: no entry. */
type Refusal = [string, string, () => Promise<Person>, ((p: Person) => AsFiledEntry) | undefined];
const listed = (reason: string) => (p: Person) => cannot(p, reason);
const REFUSALS: Refusal[] = [
  [
    "the year is not filed",
    "w2_year_not_filed",
    async () => {
      const p = await ann(env);
      await addRuns(env, p, [JUNE]);
      return p;
    },
    undefined,
  ],
  [
    "she is not in the filing",
    "w2_not_in_filing",
    async () => {
      const p = await ann(env, []);
      await electronic(env, "Bob Matches");
      await filedThen(env, p, [MARCH]);
      return p;
    },
    undefined,
  ],
  ["it was posted to her", "w2_already_given", givenFirst("portal_notice"), undefined],
  ["it was handed to her", "w2_already_given", givenFirst("paper_handed"), undefined],
  [
    "her W-2 matches the filing",
    "w2_matches_filing",
    async () => {
      const p = await ann(env);
      await filedThen(env, p, []);
      return p;
    },
    undefined,
  ],
  [
    "her figures as filed don't fit their hash",
    "w2_filed_unreadable",
    async () => {
      const p = await annDiffers(env);
      await damageFiledRow(env, p);
      return p;
    },
    listed("w2_filed_unreadable"),
  ],
  [
    "the filing has no figures of employees",
    "w2_filed_unreadable",
    async () => {
      const p = await annDiffers(env);
      await loseFiledRows(env);
      return p;
    },
    undefined,
  ],
  [
    "the name as filed is not recorded",
    "w2_identity_not_recorded",
    async () => {
      const p = await ann(env);
      await changedBeforeRecord(p, () => approved(env, p, "legal_name", NAME_NEW));
      return { ...p, name: NAME_NEW };
    },
    listed("w2_identity_not_recorded"),
  ],
  [
    "the SSN as filed is not recorded",
    "w2_identity_not_recorded",
    async () => {
      const p = await ann(env);
      await changedBeforeRecord(p, () => typeSsn(env, p, SSN_NEW));
      return p;
    },
    listed("w2_identity_not_recorded"),
  ],
  [
    "the EIN as filed is not recorded",
    "w2_identity_not_recorded",
    async () => {
      const p = await ann(env);
      await filedThen(env, p, [JUNE], fileEinNotRecorded);
      return p;
    },
    listed("w2_identity_not_recorded"),
  ],
  [
    "there was no SSN",
    "w2_identity_missing",
    async () => {
      const p = await ann(env);
      await noSsn(p);
      await filedThen(env, p);
      return p;
    },
    listed("w2_identity_missing"),
  ],
  [
    "there was no EIN",
    "w2_identity_missing",
    async () => {
      const p = await ann(env);
      await setEin(env, null);
      await filedThen(env, p);
      return p;
    },
    listed("w2_identity_missing"),
  ],
];

describe("F. refused, and nothing is written", () => {
  it.each(REFUSALS)("39. %s: %s", async (_n, error, make, entry) => {
    const p = await make();
    await refusesBoth(env, p, { error });
    expect(await offered(env, p)).toEqual(entry?.(p));
  });

  it("39. a year without a bundled form: form_not_available", async () => {
    const p = await annDiffers(env);
    await goTo(env, "2028-01-10");
    for (const act of [
      () => details(env, p, { year: 2027 }),
      () => confirm(env, p, {}, { year: 2027 }),
    ]) {
      expect(errorOf(await nothing(env, act))).toEqual([409, "form_not_available"]);
    }
  });

  it("39. a year that isn't over: refused as the packet is", async () => {
    const p = await annDiffers(env);
    for (const act of [
      () => details(env, p, { year: 2027 }),
      () => confirm(env, p, {}, { year: 2027 }),
      () => openLink(env, p, 1, { year: 2027 }),
      () => markGiven(env, p, 1, "2027-01-15", {}, { year: 2027 }),
      () => print(env, p, 2027),
    ]) {
      expect(said(await nothing<Res>(env, act as () => Promise<Res>))).toEqual([
        409,
        {
          error: "invalid_transition",
          message: "W-2 for 2027 becomes available on 2028-01-01",
        },
      ]);
    }
  });

  it("40. the SSN is not recorded and there was no EIN: the first of the table", async () => {
    const p = await ann(env);
    await setEin(env, null);
    await changedBeforeRecord(p, () => typeSsn(env, p, SSN_NEW));
    await refusesBoth(env, p, { error: "w2_identity_not_recorded" });
  });

  it("40. she has a W-2 and her filed figures are damaged: already given", async () => {
    const p = await givenFirst("paper_handed")();
    await damageFiledRow(env, p);
    await refusesBoth(env, p, { error: "w2_already_given" });
  });

  /** California's number as filed is this ciphertext, and the figures and hash agree with it. */
  async function spoilNumber(p: Person): Promise<void> {
    const { rows } = await env.t.pglite.query<{ figures: Parameters<typeof hashOf>[2] }>(
      "SELECT figures FROM w2_filed_figures WHERE employee_id = $1",
      [p.employeeId],
    );
    const [row] = rows;
    if (rows.length !== 1 || !row) throw new Error("one row of the filing");
    const stateLines = row.figures.stateLines.map((l) => ({
      ...l,
      stateIdDigest: sha256(UNREADABLE),
    }));
    const figures = { ...row.figures, stateLines };
    await pastGuard(
      env,
      "w2_filed_figures",
      `UPDATE w2_filed_figures SET figures = '${JSON.stringify(figures)}',
         box15_ciphertexts = '${JSON.stringify({ CA: UNREADABLE })}',
         boxes_hash = '${hashOf(p.employeeId, 2026, figures)}'`,
    );
  }
  const spoilFiled = (column: string) => () =>
    pastGuard(env, "w2_filed_figures", `UPDATE w2_filed_figures SET ${column} = '${UNREADABLE}'`);
  it.each([
    ["the SSN as filed", spoilFiled("ssn_ciphertext")],
    ["the EIN as filed", spoilFiled("ein_ciphertext")],
    ["a state number as filed", spoilNumber],
    ["the employee's address", (p) => setPii(env, p.employeeId, { address: UNREADABLE })],
  ] as [string, (p: Person) => Promise<unknown>][])(
    "45. %s can't be decrypted: not ready, and no mask is made up",
    async (_n, spoil) => {
      const p = await ann(env, [caRun()]);
      await typeNumber(env);
      await filedThen(env, p);
      const confirmed = askOf({ lines: true });
      expect((await details(env, p)).statusCode, "before").toBe(200);
      await spoil(p);
      for (const act of [() => details(env, p), () => confirm(env, p, { confirmed })]) {
        const res = await nothing(env, act);
        expect(errorOf(res)).toEqual([409, "w2_not_ready"]);
        expect(res.body).not.toContain("????");
      }
    },
  );
});

/** The print and the record work, and show the figures as filed. */
async function works(p: Person, now: AsFiledEntry["now"]): Promise<void> {
  expect(await offered(env, p)).toEqual(canPrint(p, { now }));
  const printId = await printed(env, p);
  expect(await look(await openLink(env, p, printId))).toEqual(packetLook(p));
  await given(env, p, printId, "2027-01-15");
  expect(await offered(env, p)).toBeUndefined();
  expect(await recorded(env, p)).toEqual(handed(p, "2027-01-15", { noW2Now: now === "no_w2_now" }));
}

describe("F. it works for", () => {
  it.each(PEOPLE)("41. an employee %s whose W-2 differs", async (_n, make) => {
    const p = await make(env);
    await filedThen(env, p);
    await works(p, "differs");
  });

  it("41. one whose W-2 of now is on hold: offered, but not in the note or its email", async () => {
    const p = await annDiffers(env);
    await setPii(env, p.employeeId, { taxId: UNREADABLE });
    expect(await notSent(env)).toEqual([]);
    await dailyRun(env, 25);
    const { rows } = await env.t.pglite.query(
      "SELECT 1 FROM email_outbox WHERE event_type = 'w2_not_sent'",
    );
    expect(rows).toEqual([]);
    await goTo(env, 15);
    await works(p, "on_hold");
  });

  it.each(PEOPLE)("41. an employee %s whose pay was all voided", async (_n, make) => {
    const p = await make(env);
    await filedThen(env, p, []);
    await voidPay(env, p);
    await works(p, "no_w2_now");
  });

  it("41. a former employee", async () => {
    const p = await annDiffers(env);
    await leaves(env, p);
    await works(p, "differs");
  });

  it("41. one on paper for whom today's figures were printed: no mark", async () => {
    const p = await pat(env);
    await filedThen(env, p);
    const runs = [MARCH, JUNE];
    const key = {
      employeeId: p.employeeId,
      taxYear: 2026,
      hash: expHash(p.employeeId, runs, 2026),
    };
    const figures = expFrozen(runs, 2026);
    await insertFrozen(env as never, { ...key, version: 2, figures, box15: null });
    await insertRawFurnishing(env as never, {
      ...key,
      method: "admin_print",
      at: "2027-01-14T11:00:00Z",
    });
    await works(p, "differs");
  });

  it("42. one who withdrew and only downloaded it before the filing; the ordinary routes refuse", async () => {
    const p = await ann(env);
    await give(env, p, "employee_download");
    await withdraw(env, p);
    await filedThen(env, p);
    for (const act of [print, mark]) {
      expect(answer(await nothing(env, () => act(env, p)))).toEqual([409, "w2_not_as_filed"]);
    }
    await works(p, "differs");
  });

  it("42. but not after a posted notice, also when she withdrew since", async () => {
    const p = await ann(env);
    await give(env, p, "portal_notice");
    await withdraw(env, p);
    await filedThen(env, p);
    await refusesBoth(env, p, { error: "w2_already_given" });
    expect(await offered(env, p)).toBeUndefined();
  });

  it("the entries are sorted by name, then id", async () => {
    const people = [];
    for (const name of ["Zoe Last", "Amy First", "Zoe Last"]) {
      people.push(await ann(env, [MARCH], name));
    }
    await fileIt(env);
    await goTo(env, 14);
    for (const p of people) await addRuns(env, p, [JUNE]);
    const res = await request(env, "GET", "/api/admin/annual-forms/w2?year=2026");
    const { asFiled } = res.json() as { asFiled?: AsFiledEntry[] };
    const [zoe, amy, zoe2] = people as [Person, Person, Person];
    expect(asFiled?.map((e) => e.employeeId)).toEqual([
      amy.employeeId,
      zoe.employeeId,
      zoe2.employeeId,
    ]);
  });
});
