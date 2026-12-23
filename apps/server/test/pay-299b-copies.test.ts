/**
 * PAY-299 PR 2 — W-2s already given out, after the EIN was changed on the
 * company page (the real route) and the daily step ran: copies, mails, flags
 * and what the PDFs print. SME acceptance cases 1 to 6 and scenario classes
 * a, b, c, d, e and g. The same outcomes with rows written by hand are in
 * pay-299-change.test.ts and pay-299-filed.test.ts. payroll-calc-auditor,
 * fail-first on 3c5b1e5; the implementer may not edit this file. Synthetic
 * data only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cleanRun, corruptEin, type Env222, run } from "./pay-222-harness.js";
import {
  caRun,
  ciphertext,
  noLogin,
  online,
  packet,
  paper,
  pdf,
  type Person,
  release,
  removeNumber,
  typeNumber,
  w3Url,
} from "./pay-222-p2-pr2-harness.js";
import { expFrozen, type Ids, insertFrozen, insertRawFurnishing } from "./pay-223-harness.js";
import {
  companyEin,
  copies,
  daily,
  digits,
  EIN_A,
  EIN_B,
  EIN_C,
  einHash,
  givePaper,
  myW2,
  owed,
  shownAt,
  showing,
  storeCompanyEin,
  versionD,
} from "./pay-299-harness.js";
import {
  boot299b,
  everything,
  file,
  put,
  reached,
  reset299b,
  saveEin,
  savedByOldImage,
  typo,
} from "./pay-299b-harness.js";
import { insertRuns, setEin } from "./w2-state-harness.js";
import { type FxRun, st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await boot299b();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset299b(env));

const ON_DEFAULT: Ids = { NY: { source: "ein_default" }, IL: { source: "ein_default" } };
const NY = [run("2026-03", st("NY"))];
const PLAIN = [cleanRun()];
const D = { box15: true };
const FILED_ON = "2027-01-05";

interface Given {
  onl: Person;
  pap: Omit<Person, "session">;
}
/** One W-2 given online and one on paper. */
async function giveOut(runs: readonly FxRun[] = NY): Promise<Given> {
  const onl = await online(env, "Olga Online", runs);
  const pap = await paper(env, "Pat Paper", runs);
  await daily(env);
  await givePaper(env, pap.employeeId);
  return { onl, pap };
}
const both = async ({ onl, pap }: Given) => ({
  online: await reached(env, onl),
  paper: await reached(env, pap),
});
const NOTHING = { online: [1, 0, false], paper: [1, 0, false] };
const CORRECTED = { online: [2, 1, false], paper: [1, 1, true] };
/** The hashes of an online employee's copies: null = shows the original EIN. */
const hashes = (id: number, cts: (string | null)[], runs: readonly FxRun[] = NY) =>
  cts.map((ct, i) => ["portal_notice", i > 0, einHash(id, runs, ct, { ids: ON_DEFAULT })]);
const ct = async () => (await companyEin(env)) as string;

it("case 1: typed wrong: the two holders are corrected, the third gets a plain W-2, all with the new EIN; a second daily step adds nothing", async () => {
  const g = await giveOut();
  const nell = await noLogin(env, "Nell New", NY);
  await typo(env, EIN_B);
  await daily(env);
  await daily(env);
  expect(await both(g)).toEqual(CORRECTED);
  expect(await copies(env, g.onl.employeeId)).toEqual(hashes(g.onl.employeeId, [null, await ct()]));
  const corrected = showing(EIN_B, { ...D, corrected: true });
  expect(await shownAt(env, myW2(), g.onl.session)).toEqual(corrected);
  expect(await shownAt(env, packet(g.pap.employeeId))).toEqual(corrected);
  expect(await shownAt(env, packet(nell))).toEqual(showing(EIN_B, D));
  // Case 6: the first version keeps the first EIN and is not marked.
  expect(await shownAt(env, myW2(1), g.onl.session)).toEqual(showing(EIN_A, D));
  expect(await shownAt(env, versionD(g.pap.employeeId, 1))).toEqual(showing(EIN_A, D));
});

it.each([
  ["with the dash", EIN_A],
  ["without the dash", digits(EIN_A)],
])("case 2: the same EIN %s: no copy, mail or flag", async (_n, typed) => {
  const g = await giveOut();
  expect(await saveEin(env, typed)).toBe(false);
  await daily(env);
  expect(await both(g)).toEqual(NOTHING);
  expect(await shownAt(env, packet(g.pap.employeeId))).toEqual(showing(EIN_A, D));
});

it("case 4: a real new EIN, so no reason is sent: refused, nothing saved, the copies stand", async () => {
  const g = await giveOut();
  const before = await everything(env);
  const res = await put(env, { ein: EIN_B });
  expect([res.statusCode, res.json()]).toEqual([
    409,
    {
      error: "ein_reason_required",
      einStatus: "readable",
      w2sGiven: [{ taxYear: 2026, employees: 2, filed: false }],
    },
  ]);
  expect(await everything(env)).toBe(before);
  await daily(env);
  expect(await both(g)).toEqual(NOTHING);
  expect(await shownAt(env, myW2(), g.onl.session)).toEqual(showing(EIN_A, D));
});

describe("(a) the EIN changes partway", () => {
  it("case 3: A to B to A: before the daily step nothing is sent; after it, holders of B are corrected to A", async () => {
    const g = await giveOut();
    await typo(env, EIN_B);
    await typo(env, EIN_A);
    await daily(env);
    expect(await both(g)).toEqual(NOTHING);
    await typo(env, EIN_B);
    const b = await ct();
    await daily(env);
    await typo(env, EIN_A);
    await daily(env);
    await daily(env);
    expect(await copies(env, g.onl.employeeId)).toEqual(hashes(g.onl.employeeId, [null, b, null]));
    expect(await both(g)).toEqual({ online: [3, 2, false], paper: [1, 1, false] });
    expect(await shownAt(env, versionD(g.onl.employeeId, 2))).toEqual(showing(EIN_B, D));
  });

  it("A to B to C to B, C before the daily step: B stands", async () => {
    const { onl } = await giveOut();
    await typo(env, EIN_B);
    const b = await ct();
    await daily(env);
    await typo(env, EIN_C);
    await typo(env, EIN_B);
    await daily(env);
    expect(await copies(env, onl.employeeId)).toEqual(hashes(onl.employeeId, [null, b]));
  });

  it("no EIN when the W-2s went out, then one is added: corrected; the first version stays blank", async () => {
    await setEin(env, null);
    const g = await giveOut(PLAIN);
    await saveEin(env, EIN_A, "not_on_file");
    await daily(env);
    expect(await both(g)).toEqual(CORRECTED);
    expect(await copies(env, g.onl.employeeId)).toEqual(
      hashes(g.onl.employeeId, [null, await ct()], PLAIN),
    );
    expect(await shownAt(env, myW2(), g.onl.session)).toEqual(showing(EIN_A, { corrected: true }));
    expect(await shownAt(env, myW2(1), g.onl.session)).toEqual(showing(null));
  });

  it("no EIN and no W-2 given, then one is added: first W-2s are plain", async () => {
    await setEin(env, null);
    const nell = await noLogin(env, "Nell New", PLAIN);
    const onl = await online(env, "Olga Online", PLAIN);
    await saveEin(env, EIN_A);
    const a = await ct();
    await daily(env);
    expect(await shownAt(env, packet(nell))).toEqual(showing(EIN_A));
    expect(await shownAt(env, myW2(), onl.session)).toEqual(showing(EIN_A));
    await daily(env);
    // The original is "none" (ruling 13): a digest, and still no correction.
    expect((await copies(env, onl.employeeId))[0]).toEqual([
      "portal_notice",
      false,
      einHash(onl.employeeId, PLAIN, a),
    ]);
    expect((await copies(env, onl.employeeId)).map((c) => c[1])).not.toContain(true);
    expect((await reached(env, onl)).slice(1)).toEqual([0, false]);
    expect(await owed(env, nell)).toBe(false);
    await typo(env, EIN_B);
    expect(await shownAt(env, versionD(nell, 1))).toEqual(showing(EIN_A));
  });

  it("the EIN can't be read, then is typed again: all are corrected; the first version is refused", async () => {
    const g = await giveOut();
    await corruptEin(env);
    await daily(env);
    expect(await both(g)).toEqual(NOTHING);
    await saveEin(env, EIN_A, "not_on_file");
    await daily(env);
    expect(await both(g)).toEqual(CORRECTED);
    const res = await pdf(env, versionD(g.onl.employeeId, 1));
    expect([res.statusCode, res.json()]).toEqual([409, { error: "w2_version_unreadable" }]);
  });

  it("the EIN can't be read, and the number typed is the one the copies show: they stand", async () => {
    const g = await giveOut();
    await typo(env, EIN_B);
    await daily(env);
    await givePaper(env, g.pap.employeeId);
    const before = await both(g);
    await corruptEin(env);
    await daily(env);
    await saveEin(env, EIN_B, "not_on_file");
    await daily(env);
    expect(await both(g)).toEqual(before);
    expect(before).toEqual({ online: [2, 1, false], paper: [2, 1, false] });
  });
});

describe("(b) data from the previous release", () => {
  it("2025 (v1) and 2026 (v2) copies: both years are corrected, the first versions keep the old EIN", async () => {
    const runs = [run("2025-03", st("NY")), ...NY];
    const pap = await paper(env, "Pat Paper", runs);
    const id = pap.employeeId;
    for (const year of [2025, 2026]) {
      const o = { year, ids: ON_DEFAULT };
      const row = { employeeId: id, taxYear: year, hash: einHash(id, runs, null, o) };
      const figures = expFrozen(runs, year, ON_DEFAULT);
      await insertFrozen(env as never, { ...row, version: year - 2024, figures, box15: null });
      await insertRawFurnishing(env as never, { ...row, method: "paper_handed" });
    }
    await typo(env, EIN_B);
    await daily(env);
    for (const year of [2025, 2026]) {
      const box15 = year === 2026;
      expect([year, await owed(env, id, year)]).toEqual([year, true]);
      expect(await shownAt(env, packet(id, year))).toEqual(
        showing(EIN_B, { box15, corrected: true }),
      );
      expect(await shownAt(env, versionD(id, 1, year))).toEqual(showing(EIN_A, { box15 }));
    }
  });

  it("an EIN in plain text, typed again: the copies stand; changed: corrected", async () => {
    await storeCompanyEin(env, EIN_A);
    const g = await giveOut();
    expect(await saveEin(env, EIN_A)).toBe(false);
    await daily(env);
    expect(await both(g)).toEqual(NOTHING);
    await typo(env, EIN_B);
    await daily(env);
    expect(await both(g)).toEqual(CORRECTED);
    expect(await shownAt(env, versionD(g.onl.employeeId, 1))).toEqual(showing(EIN_A, D));
  });

  it.each([
    ["another number", EIN_C],
    ["the same number", EIN_B],
  ])(
    "saved by the previous image during a rollback (%s): its copies still print after the next change",
    async (_n, ein) => {
      const { onl } = await giveOut();
      const id = onl.employeeId;
      await typo(env, EIN_B);
      const b = await ct();
      await daily(env);
      const old = await savedByOldImage(env, ein);
      await daily(env);
      expect(await copies(env, id)).toEqual(hashes(id, [null, b, old]));
      await typo(env, EIN_A);
      await daily(env);
      expect(await shownAt(env, versionD(id, 2))).toEqual(showing(EIN_B, D));
      expect(await shownAt(env, versionD(id, 3))).toEqual(showing(ein, D));
      expect(await shownAt(env, myW2(), onl.session)).toEqual(
        showing(EIN_A, { ...D, corrected: true }),
      );
    },
  );
});

it("(d) a run is added and the EIN changed before one daily step: one corrected copy with both", async () => {
  const g = await giveOut();
  const id = g.onl.employeeId;
  const more = run("2026-06", st("NY"), 2_500, { grossCents: 100_000 });
  await insertRuns(env, id, [more]);
  await typo(env, EIN_B);
  await daily(env);
  await daily(env);
  expect((await copies(env, id)).slice(1)).toEqual([
    ["portal_notice", true, einHash(id, [...NY, more], await ct(), { ids: ON_DEFAULT })],
  ]);
  expect(await reached(env, g.onl)).toEqual([2, 1, false]);
});

describe("(e) filed years", () => {
  it("case 5: 2025 filed, 2026 open: only 2026 is corrected; the 2025 W-2 and W-3 keep the EIN as filed", async () => {
    const pap = await paper(env, "Pat Paper", [run("2025-03", st("NY")), ...NY]);
    const id = pap.employeeId;
    await givePaper(env, id, 2025);
    await givePaper(env, id, 2026);
    await file(env, FILED_ON, 2025);
    await typo(env, EIN_B);
    await daily(env);
    expect([await owed(env, id, 2025), await owed(env, id, 2026)]).toEqual([false, true]);
    expect(await shownAt(env, packet(id, 2025))).toEqual(showing(EIN_A));
    expect(await shownAt(env, w3Url(2025))).toEqual(showing(EIN_A));
    expect(await shownAt(env, packet(id))).toEqual(showing(EIN_B, { ...D, corrected: true }));
    expect(await shownAt(env, w3Url())).toEqual(showing(EIN_B, D));
  });

  it("filed without an EIN, New York left blank; one is added after: the filed W-2 and W-3 stay blank", async () => {
    await setEin(env, null);
    const id = await noLogin(env, "Noah None", NY);
    await release(env, "NY");
    await givePaper(env, id);
    await file(env, FILED_ON);
    expect(await saveEin(env, EIN_A)).toBe(true); // every year given is filed: no reason
    await daily(env);
    expect(await owed(env, id)).toBe(false);
    for (const url of [packet(id), w3Url(), versionD(id, 1)]) {
      expect([url, await shownAt(env, url)]).toEqual([url, showing(null)]);
    }
  });
});

it("(g) California released and New York on the default: one corrected copy with the new EIN, California blank", async () => {
  const runs = [caRun(), run("2026-05", st("NY"))];
  await typeNumber(env);
  const ids: Ids = { ...ON_DEFAULT, CA: { source: "entered", ct: await ciphertext(env) } };
  const onl = await online(env, "Holly Holder", runs);
  await daily(env);
  await removeNumber(env);
  await release(env);
  await typo(env, EIN_B);
  await daily(env);
  await daily(env);
  const id = onl.employeeId;
  expect(await copies(env, id)).toEqual([
    ["portal_notice", false, einHash(id, runs, null, { ids })],
    ["portal_notice", true, einHash(id, runs, await ct(), { ids: ON_DEFAULT })],
  ]);
});
