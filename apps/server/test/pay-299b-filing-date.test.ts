/**
 * PAY-299 PR 2, rulings 2, 12 and 13 — a W-2/W-3 marked filed after an EIN change that
 * was made after the filing date: the year has the EIN in force on the
 * filing date. The newest w2_eins row whose company-local date is on or
 * before it, else the original; a change on the filing date counts as made
 * before the filing. payroll-calc-auditor, fail-first on 3c5b1e5; the
 * implementer may not edit this file. Synthetic data only. "guard:" = green
 * before the change too.
 *
 * PAY-304 ruling 1: a filing dated before the first EIN asks the owner what box
 * b and box 15 showed. "None" keeps the outcome tested here.
 *
 * Company time zone Europe/Madrid (UTC+1 in January) unless a test says
 * otherwise. The clock runs from 2027-01-06 to 2027-01-20.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cleanRun, corruptEin, type Env222, run, UNREADABLE } from "./pay-222-harness.js";
import {
  copyD,
  noLogin,
  openFiling,
  packet,
  pdf,
  release,
  sha256,
  typeNumber,
  w2Row,
  w3Url,
} from "./pay-222-p2-pr2-harness.js";
import { pageStrings } from "./pay-223-harness.js";
import { filedRows, recompute } from "./pay-236-harness.js";
import {
  companyEin,
  digits,
  EIN_A,
  EIN_B,
  EIN_C,
  filedDigests,
  givePaper,
  owed,
  shownAt,
  showing,
  storeCompanyEin,
} from "./pay-299-harness.js";
import {
  ADDRESS_OLD,
  boot299b,
  everything,
  file,
  filedEin,
  filingId,
  NAME,
  postFile,
  put,
  reset299b,
  saveEin,
  savedByOldImage,
  setClock,
  typo,
} from "./pay-299b-harness.js";
import { answer, needs } from "./pay-304c-harness.js";
import { insertRuns, setEin, voidRun } from "./w2-state-harness.js";
import { st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await boot299b();
}, 180_000);
afterAll(async () => env.close());

const NY = [run("2026-03", st("NY"))];
/** January 2027. */
const day = (d: number) => `2027-01-${String(d).padStart(2, "0")}`;
const noon = (d: number) => setClock(env, `${day(d)}T11:00:00Z`);
let id: number;

beforeEach(async () => {
  await reset299b(env);
  await noon(6);
  id = await noLogin(env, "Fil Ed", NY);
});

/** As if it had not been marked filed, and no W-2 given. */
const unfile = () =>
  env.t.pglite.exec(`TRUNCATE tax_filings RESTART IDENTITY CASCADE;
    TRUNCATE w2_furnishings, w2_furnished_figures`);

/** The filing names `ein` (its ciphertext `ct`), and every form prints it. */
async function filedWith(
  filing: number,
  ein: string | null,
  ct: string | null,
  o: {
    digest?: boolean;
    year?: number;
    employee?: number;
    box15?: boolean;
    /** PAY-304: the name in the figures: the one on file on the filing date, when it changed since. */
    name?: string | undefined;
  } = {},
): Promise<void> {
  const [year, who] = [o.year ?? 2026, o.employee ?? id];
  const status = ct === null ? "missing" : "recorded";
  expect(await filedEin(env, filing)).toEqual([
    { status, ct, ein: ein === null ? null : digits(ein) },
  ]);
  const digest = o.digest && ct !== null ? sha256(ct) : undefined;
  expect(await filedDigests(env, filing)).toEqual([[1, digest, true]]);
  const [row] = await filedRows(env as never, filing);
  expect((row?.figures as { employer?: unknown } | undefined)?.employer).toEqual(
    o.name === undefined ? undefined : { name: o.name, address: ADDRESS_OLD },
  );
  const want = showing(ein, { box15: o.box15 ?? year >= 2026 });
  for (const url of [packet(who, year), copyD(who, year), w3Url(year)]) {
    const got = await shownAt(env, url);
    expect([url, got.ein, got.box15]).toEqual([url, want.ein, want.box15]);
  }
}

describe("several changes: A, B on the 8th, C on the 10th, back to A on the 12th; recorded on the 14th", () => {
  it.each([
    [7, "A", EIN_A],
    [8, "B", EIN_B],
    [9, "B", EIN_B],
    [10, "C", EIN_C],
    [11, "C", EIN_C],
    [12, "A again", EIN_A],
    [14, "A again", EIN_A],
  ] as const)("filed on the %sth: %s", async (on, _n, ein) => {
    const cts = new Map([[EIN_A, (await companyEin(env)) as string]]);
    for (const [d, next] of [
      [8, EIN_B],
      [10, EIN_C],
      [12, EIN_A],
    ] as const) {
      await noon(d);
      await saveEin(env, next);
      cts.set(next, (await companyEin(env)) as string);
    }
    await noon(14);
    // Back to A is the original again: its W-2s carry no digest.
    await filedWith(await file(env, day(on)), ein, cts.get(ein) as string, {
      digest: ein !== EIN_A,
    });
  });

  it("three changes on the filing date: the last one of the day", async () => {
    await noon(8);
    for (const ein of [EIN_B, EIN_A, EIN_C]) await saveEin(env, ein);
    const c = await companyEin(env);
    await noon(9);
    await saveEin(env, EIN_B);
    await filedWith(await file(env, day(8)), EIN_C, c, { digest: true });
  });
});

describe("the day is the company-local day", () => {
  it.each([
    ["Europe/Madrid", "23:59:30 on the filing date", "2027-01-09T22:59:30Z", true],
    ["Europe/Madrid", "00:00:30 on the next day", "2027-01-09T23:00:30Z", false],
    ["America/Chicago", "23:59:30 on the filing date", "2027-01-10T05:59:30Z", true],
    ["America/Chicago", "00:00:30 on the next day", "2027-01-10T06:00:30Z", false],
  ])("%s, changed at %s", async (tz, _n, iso, before) => {
    env.t.config.appTz = tz;
    const a = await companyEin(env);
    await setClock(env, iso);
    await saveEin(env, EIN_B);
    const b = await companyEin(env);
    await noon(12);
    const filing = await file(env, day(9));
    if (before) await filedWith(filing, EIN_B, b, { digest: true });
    else await filedWith(filing, EIN_A, a);
  });
});

describe("what was on file before the first change", () => {
  it("none: filed before one was added: recorded as missing, and the forms stay blank", async () => {
    await env.t.pglite.exec("TRUNCATE payroll_runs CASCADE");
    await insertRuns(env, id, [cleanRun()]);
    await setEin(env, null);
    await givePaper(env, id);
    await noon(10);
    await saveEin(env, EIN_A, "not_on_file");
    const a = await companyEin(env);
    await noon(12);
    await filedWith(await file(env, day(9), 2026, answer("none")), null, null);
    expect(await owed(env, id)).toBe(false);
    await unfile();
    await filedWith(await file(env, day(10)), EIN_A, a, { digest: true, box15: false });
  });

  it("none, and New York left blank: the figures as filed have no New York number either", async () => {
    await setEin(env, null);
    await release(env, "NY");
    await givePaper(env, id);
    await noon(10);
    await saveEin(env, EIN_A, "not_on_file");
    await noon(12);
    const filing = await file(env, day(9), 2026, answer("none", { NY: "blank" }));
    await filedWith(filing, null, null);
    const [row] = await filedRows(env as never, filing);
    expect(row?.figures.stateLines).toMatchObject([{ state: "NY", stateIdSource: null }]);
    expect(await w2Row(env, id)).toMatchObject({ blocked: false, correctionToFurnish: false });
  });

  it.each([
    ["NY", "004170417"],
    ["IL", "000417041417"],
  ])(
    "ruling 22, replaced by PAY-304 ruling 1: none, and no %s number or release: the owner is asked, nothing is recorded; filed once the number is entered",
    async (state, number) => {
      await env.t.pglite.exec("TRUNCATE payroll_runs CASCADE");
      await insertRuns(env, id, [run("2026-03", st(state))]);
      await setEin(env, null);
      await noon(10);
      await saveEin(env, EIN_A);
      await noon(12);
      const filing = await filingId(env);
      const { worksheetHash } = await openFiling(env, filing);
      const before = await everything(env);
      const res = await postFile(env, filing, day(9), worksheetHash);
      expect([res.statusCode, res.json()]).toEqual(needs({ states: [state] }));
      expect(await everything(env)).toBe(before);

      await typeNumber(env, number, state);
      await file(env, day(9), 2026, answer("none"));
      expect((await filedEin(env, filing)).map((r) => [r.status, r.ein])).toEqual([
        ["missing", null],
      ]);
      const [page] = await pageStrings((await pdf(env, w3Url())).rawPayload);
      expect(page).toEqual(expect.arrayContaining([state, number]));
      for (const ein of [EIN_A, digits(EIN_A)]) expect(page).not.toContain(ein);
    },
  );

  it("an unreadable one: filed before it was typed again is refused, nothing is recorded; from that day on it is filed", async () => {
    await corruptEin(env);
    await noon(10);
    await saveEin(env, EIN_A);
    const a = await companyEin(env);
    await noon(12);
    const filing = await filingId(env);
    const { worksheetHash } = await openFiling(env, filing);
    const before = await everything(env);
    const res = await postFile(env, filing, day(9), worksheetHash);
    expect([res.statusCode, res.json()]).toEqual([
      409,
      { error: "w2_not_ready", issues: ["ein_unreadable"] },
    ]);
    expect(await everything(env)).toBe(before);
    await filedWith(await file(env, day(10)), EIN_A, a, { digest: true });
  });

  it("an unreadable one now, after a change: refused whatever the filing date", async () => {
    await noon(8);
    await saveEin(env, EIN_B);
    await storeCompanyEin(env, UNREADABLE);
    const filing = await filingId(env);
    for (const on of [day(7), day(8)]) {
      const res = await postFile(env, filing, on, "0".repeat(64));
      expect([on, res.statusCode, res.json()]).toEqual([
        on,
        409,
        { error: "w2_not_ready", issues: ["ein_unreadable"] },
      ]);
    }
  });
});

it("two years, two filing dates: each year has its own EIN", async () => {
  await insertRuns(env, id, [run("2025-03", st("NY"))]);
  const a = await companyEin(env);
  await noon(10);
  await saveEin(env, EIN_B);
  const b = await companyEin(env);
  await noon(12);
  await filedWith(await file(env, day(8), 2025), EIN_A, a, { year: 2025 });
  await filedWith(await file(env, day(11), 2026), EIN_B, b, { digest: true });
});

it("a corrected worksheet keeps the EIN as filed", async () => {
  const [extra] = await insertRuns(env, id, [run("2026-06", st("NY"), 2_500)]);
  const a = await companyEin(env);
  await noon(10);
  await saveEin(env, EIN_B);
  await noon(12);
  const filing = await file(env, day(9));
  await voidRun(env, extra?.id as number);
  await recompute(env as never, filing);
  expect(await filedDigests(env, filing)).toEqual([
    [1, undefined, true],
    [2, undefined, true],
  ]);
  expect((await filedEin(env, filing)).map((r) => r.ct)).toEqual([a, a]);
});

describe("saves that change no number", () => {
  it("the same EIN saved after the filing date: the EIN is recorded", async () => {
    const a = await companyEin(env);
    await noon(10);
    expect(await saveEin(env, EIN_A)).toBe(false);
    await noon(12);
    await filedWith(await file(env, day(9)), EIN_A, a);
  });

  it("the same, after an earlier change", async () => {
    await noon(8);
    await saveEin(env, EIN_B);
    const b = await companyEin(env);
    await noon(10);
    await typo(env, digits(EIN_B));
    await noon(12);
    await filedWith(await file(env, day(9)), EIN_B, b, { digest: true });
  });
});

it("guard: no row in w2_eins and an EIN edit of release 1 after the filing date: not recorded, as today", async () => {
  await noon(10);
  await savedByOldImage(env, EIN_B);
  await noon(12);
  const filing = await file(env, day(9));
  expect(await filedEin(env, filing)).toEqual([{ status: "not_recorded", ct: null, ein: null }]);
  expect(await filedDigests(env, filing)).toEqual([[1, undefined, true]]);
});

/**
 * Ruling 12. An "EIN event" is a company.update audit event with einMasked;
 * it is unmatched when no w2_eins row was written with it (release 1 and an
 * older image during a rollback write none).
 */
describe("ruling 12: EIN events without a row", () => {
  type Step = ["new" | "old" | "name", string, string?];
  const REFUSED = "refused";
  /** `original`: the EIN is the lowest row's, so the W-2s carry no digest. */
  type Expected = typeof REFUSED | null | { ein: string; original?: true; name?: string };
  const EIN_D = "00-0000004";

  const CASES: [
    string,
    { none?: true; steps: Step[]; filed: number; sent?: object; want: Expected },
  ][] = [
    [
      "nothing after the filing date, the last change by an older image: the EIN on file",
      {
        steps: [
          ["new", "07T11", EIN_B],
          ["old", "08T11", EIN_C],
        ],
        filed: 9,
        want: { ein: EIN_C },
      },
    ],
    [
      "nothing after the filing date, the last change with a row: the EIN on file",
      {
        steps: [
          ["old", "07T11", EIN_C],
          ["new", "08T11", EIN_B],
        ],
        filed: 9,
        want: { ein: EIN_B },
      },
    ],
    [
      "only a name saved after the filing date: the EIN on file",
      {
        steps: [
          ["new", "08T11", EIN_B],
          ["name", "10T11"],
        ],
        filed: 9,
        want: { ein: EIN_B, name: NAME },
      },
    ],
    [
      "an older image's change, and only a name saved after the filing date: the EIN on file",
      {
        steps: [
          ["new", "07T11", EIN_B],
          ["old", "08T11", EIN_C],
          ["name", "10T11"],
        ],
        filed: 9,
        want: { ein: EIN_C, name: NAME },
      },
    ],
    [
      "a name saved between the row and the filing date is not an EIN event: the row",
      {
        steps: [
          ["new", "07T11", EIN_B],
          ["name", "08T11"],
          ["new", "10T11", EIN_D],
        ],
        filed: 9,
        // The EIN save of the 10th also put the first name back.
        want: { ein: EIN_B, name: "Renamed Corp" },
      },
    ],
    [
      "only a name saved after the filing date, no change ever: the EIN on file",
      { steps: [["name", "10T11"]], filed: 9, want: { ein: EIN_A, original: true, name: NAME } },
    ],
    [
      "unmatched between the row and the filing date: refused",
      {
        steps: [
          ["new", "07T11", EIN_B],
          ["old", "08T11", EIN_C],
          ["new", "10T11", EIN_D],
        ],
        filed: 9,
        want: REFUSED,
      },
    ],
    [
      "unmatched on the filing date itself, after the row: refused",
      {
        steps: [
          ["new", "07T11", EIN_B],
          ["old", "08T11", EIN_C],
          ["new", "10T11", EIN_D],
        ],
        filed: 8,
        want: REFUSED,
      },
    ],
    [
      "the same day, unmatched after the row: refused",
      {
        steps: [
          ["new", "08T11", EIN_B],
          ["old", "08T12", EIN_C],
          ["new", "10T11", EIN_D],
        ],
        filed: 8,
        want: REFUSED,
      },
    ],
    [
      "the same day, unmatched before the row: the row",
      {
        steps: [
          ["old", "08T10", EIN_C],
          ["new", "08T11", EIN_B],
          ["new", "10T11", EIN_D],
        ],
        filed: 8,
        want: { ein: EIN_B },
      },
    ],
    [
      "unmatched after the filing date, a row before it: the row",
      {
        steps: [
          ["new", "08T11", EIN_B],
          ["old", "09T11", EIN_C],
          ["new", "10T11", EIN_D],
        ],
        filed: 8,
        want: { ein: EIN_B },
      },
    ],
    [
      "no row yet, unmatched between the filing date and the first row: refused",
      {
        steps: [
          ["old", "10T11", EIN_B],
          ["new", "11T11", EIN_C],
        ],
        filed: 9,
        want: REFUSED,
      },
    ],
    [
      "the same with the same EIN saved again on release 1, which also logged it: refused",
      {
        steps: [
          ["old", "10T11", EIN_A],
          ["new", "11T11", EIN_C],
        ],
        filed: 9,
        want: REFUSED,
      },
    ],
    [
      "no row yet, unmatched on the filing date: the original",
      {
        steps: [
          ["old", "10T11", EIN_B],
          ["new", "11T11", EIN_C],
        ],
        filed: 10,
        want: { ein: EIN_B, original: true },
      },
    ],
    [
      "no row yet, unmatched before the filing date: the original",
      {
        steps: [
          ["old", "07T11", EIN_B],
          ["new", "10T11", EIN_C],
        ],
        filed: 8,
        want: { ein: EIN_B, original: true },
      },
    ],
    [
      "no row yet, unmatched after the first row: the original",
      {
        steps: [
          ["new", "10T11", EIN_B],
          ["old", "11T11", EIN_C],
        ],
        filed: 9,
        want: { ein: EIN_A, original: true },
      },
    ],
    [
      "none on file when filed, no W-2 given; one added and corrected later: none",
      {
        none: true,
        steps: [
          ["new", "10T11", EIN_A],
          ["new", "11T11", EIN_B],
        ],
        filed: 9,
        sent: answer("none", {}, EIN_B),
        want: null,
      },
    ],
    [
      "none on file, one added on the filing date and corrected later: the added one",
      {
        none: true,
        steps: [
          ["new", "10T11", EIN_A],
          ["new", "11T11", EIN_B],
        ],
        filed: 10,
        want: { ein: EIN_A },
      },
    ],
  ];

  it.each(CASES)("%s", async (_n, c) => {
    // No state line: a year without an EIN then has nothing else to hold it.
    await env.t.pglite.exec("TRUNCATE payroll_runs CASCADE");
    await insertRuns(env, id, [cleanRun()]);
    if (c.none) await setEin(env, null);
    const cts = new Map([[EIN_A, await companyEin(env)]]);
    for (const [how, when, ein] of c.steps) {
      await setClock(env, `2027-01-${when}:00:00Z`);
      if (how === "name") {
        const res = await put(env, { legalName: "Renamed Corp" });
        expect(res.statusCode, res.body).toBe(200); // no W-2 given yet: no question
      } else if (how === "old") await savedByOldImage(env, ein as string);
      else await saveEin(env, ein as string);
      if (ein !== undefined) cts.set(ein, await companyEin(env));
    }
    await noon(14);
    if (c.want === REFUSED) {
      const filing = await filingId(env);
      const { worksheetHash } = await openFiling(env, filing);
      const before = await everything(env);
      const res = await postFile(env, filing, day(c.filed), worksheetHash);
      expect([res.statusCode, res.json()]).toEqual([
        409,
        { error: "w2_not_ready", issues: ["ein_unreadable"] },
      ]);
      expect(await everything(env)).toBe(before);
      return;
    }
    const filing = await file(env, day(c.filed), 2026, c.sent);
    if (c.want === null) return filedWith(filing, null, null);
    const { ein, original, name } = c.want;
    await filedWith(filing, ein, cts.get(ein) as string, { digest: !original, box15: false, name });
  });
});
