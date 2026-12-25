/**
 * PAY-304 item 2, PR 2 — a W-2/W-3 dated before the first EIN is recorded with
 * the owner's answers: what is stored, answered and printed, and what later
 * happens to it. Independent test author, fail-first on 3094653; the
 * implementer may not edit this file. Contract: pay-304c-harness.ts; sources
 * and oracle: pay-304b-harness.ts. Synthetic data only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { syncDeposits } from "../src/deposits/service.js";
import { cleanRun, type Env222, run } from "./pay-222-harness.js";
import {
  CA_ID,
  ciphertext,
  copyD,
  corruptNumber,
  release,
  sha256,
  typeNumber,
  w3Url,
} from "./pay-222-p2-pr2-harness.js";
import { recompute } from "./pay-236-harness.js";
import { companyEin, digits, EIN_A, EIN_B, EIN_C, filedDigests } from "./pay-299-harness.js";
import { boot299b, file, filedEin, setClock, typo } from "./pay-299b-harness.js";
import {
  allForms,
  type Box15,
  type BoxB,
  dailyJob,
  expForms,
  fileAnswered,
  filedLines,
  firstEin,
  form,
  type Named,
  noon,
  onList,
  person,
  plain,
  reset304b,
  rowsOf,
  w2Pages,
  w3Hash,
  w3Page,
  worksheetHashes,
} from "./pay-304b-harness.js";
import {
  answer,
  fileSent,
  notice,
  PAIRS,
  printed,
  shows,
  tryFile,
  unfile,
  written,
} from "./pay-304c-harness.js";
import { federalConfig, insertRuns, voidRun } from "./w2-state-harness.js";
import { st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await boot299b();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset304b(env));

const A = digits(EIN_A);
const NY = [run("2026-03", st("NY"))];
const IL = [run("2026-04", st("IL"), 7_700)];
const BOX_B: BoxB[] = ["on_file", "none", "other"];

/** The route's rows and forms, against the oracle's; then the same year filed by the PR 1 helper. */
async function sameAsHelper(
  people: readonly Named[],
  ein: BoxB,
  box15: Box15,
  entered: Record<string, { ct: string; plain: string }> = {},
): Promise<number> {
  const { id, body } = await fileSent(env, { ein, box15 });
  expect(body).toMatchObject({ filing: { status: "filed" }, einAsFiled: notice(ein) });
  const numbers = Object.entries(entered);
  const ids = {
    ...printed(box15),
    ...Object.fromEntries(numbers.map(([s, n]) => [s, n.plain])),
  };
  expect(await allForms(env, people)).toEqual(expForms(people, shows(ein), ids));
  expect(await worksheetHashes(env, id)).toEqual([w3Hash(people), w3Hash(people)]);
  const real = await written(env);
  expect([real.figures.length, real.audit.length]).toEqual([people.length, 1]);
  await unfile(env);
  await fileAnswered(env, people, {
    ein,
    box15,
    entered: Object.fromEntries(numbers.map(([s, n]) => [s, n.ct])),
  });
  expect(real).toEqual(await written(env));
  return id;
}

describe("every allowed answer: W-3, Copy D, packet and stored version, and every column as the PR 1 helper writes it", () => {
  it.each((["NY", "IL"] as const).flatMap((s) => PAIRS.map(([b, x]) => [s, b, x] as const)))(
    "%s: box b %s, box 15 %s; with tax and without on two W-2s",
    async (state, ein, box15) => {
      const people = [
        await person(env, "Fil Ed", [run("2026-03", st(state))]),
        await person(env, "Zed Zero", [run("2026-03", st(state), 0)]),
      ];
      await firstEin(env);
      await sameAsHelper(people, ein, { [state]: box15 });
    },
  );

  it.each([
    ["on_file", { IL: "blank", NY: "ein" }],
    ["on_file", { IL: "ein", NY: "blank" }],
    ["none", { IL: "other", NY: "blank" }],
    ["other", { IL: "blank", NY: "other" }],
  ] satisfies [BoxB, Box15][])(
    "box b %s, %j: one W-2 with Illinois, New York and an entered California number, one without a state",
    async (ein, box15) => {
      await typeNumber(env);
      const people = [
        await person(env, "Tex As", [cleanRun()]),
        await person(env, "Three States", [...NY, ...IL, run("2026-05", st("CA"), 1_234)]),
      ];
      await firstEin(env);
      await sameAsHelper(people, ein, box15, { CA: { ct: await ciphertext(env), plain: CA_ID } });
    },
  );

  it.each(BOX_B)("box b %s: no state line, so nothing is answered for a state", async (ein) => {
    const people = [await person(env, "Tex As", [cleanRun()])];
    await firstEin(env);
    await sameAsHelper(people, ein, {});
  });

  it.each(PAIRS)("New York without tax only: box b %s, box 15 %s", async (ein, box15) => {
    const people = [await person(env, "Zed Zero", [run("2026-03", st("NY"), 0)])];
    await firstEin(env);
    await sameAsHelper(people, ein, { NY: box15 });
  });

  it.each(BOX_B)(
    "box b %s: an entered New York number is not asked and prints; Illinois is",
    async (ein) => {
      const plainNumber = "004170417";
      await typeNumber(env, plainNumber, "NY");
      const people = [await person(env, "Two States", [...NY, ...IL])];
      await firstEin(env);
      const entered = { NY: { ct: await ciphertext(env, "NY"), plain: plainNumber } };
      await sameAsHelper(people, ein, { IL: "blank" }, entered);
    },
  );

  it.each(PAIRS)(
    "Illinois left blank by the owner before the first EIN: box b %s, box 15 %s; no new release",
    async (ein, box15) => {
      const people = [await person(env, "Ill Inois", IL)];
      await release(env, "IL");
      const releases = await rowsOf(env, "w2_state_id_releases");
      await firstEin(env);
      await sameAsHelper(people, ein, { IL: box15 });
      expect(await rowsOf(env, "w2_state_id_releases")).toEqual(releases);
      expect(await rowsOf(env, "company_state_ids")).toEqual([]);
    },
  );
});

it("a different EIN: recorded as not known, without a ciphertext, but the figures carry the digest of the EIN on file", async () => {
  await person(env, "Fil Ed", NY);
  const ct = await firstEin(env);
  const { id } = await fileSent(env, { ein: "other", box15: { NY: "other" } });
  expect(await filedEin(env, id)).toEqual([{ status: "not_recorded", ct: null, ein: null }]);
  expect(await filedDigests(env, id)).toEqual([[1, sha256(ct), true]]);
});

it.each(BOX_B)(
  "ruling 38: a saved New York number that can't be read, left blank by the owner, box b %s: only box b is answered; the line stays without a number",
  async (ein) => {
    await typeNumber(env, "004170417", "NY");
    await corruptNumber(env, "NY");
    const p = await person(env, "Fil Ed", NY);
    await release(env, "NY");
    await firstEin(env);
    const { id } = await fileSent(env, { ein, box15: {} });
    expect(await filedLines(env, id, p.employeeId)).toEqual([["NY", null]]);
    expect(await onList(env, p.employeeId)).toEqual({
      blocked: false,
      sources: { NY: null },
      numbers: ["warn state_id_released NY"],
    });
    expect(await allForms(env, [p])).toEqual(expForms([p], shows(ein), { NY: null }));
    expect(await worksheetHashes(env, id)).toEqual([w3Hash([p]), w3Hash([p])]);
  },
);

describe("the audit event", () => {
  const events = async () => (await written(env)).audit;
  const after = {
    status: "filed",
    filedOn: "2027-01-09",
    filingMethod: "mail",
    filingReference: "SYNTH-299",
  };

  it.each(PAIRS)(
    "box b %s, box 15 %s: names the owner's answers, nothing else is new",
    async (ein, box15) => {
      await person(env, "Fil Ed", NY);
      await firstEin(env);
      await fileSent(env, { ein, box15: { NY: box15 } });
      expect(await events()).toEqual([
        {
          action: "tax_filing.file",
          entity: "tax_filing",
          before: { status: "ready", dueDate: "2027-02-01" },
          after: {
            ...after,
            w2Identities: { employees: 1, incomplete: ein === "other" ? 1 : 0 },
            w2OwnerAnswers: { ein, box15: { NY: box15 } },
          },
        },
      ]);
    },
  );

  it.each([
    ["the EIN was on file by then", "2027-01-10"],
    ["no EIN at all", "2027-01-09"],
  ])("guard: nothing was asked (%s): no answers in it", async (_n, filedOn) => {
    await person(env, "Tex As", [cleanRun()]);
    if (filedOn === "2027-01-10") await firstEin(env);
    else await noon(env, 12);
    await file(env, filedOn);
    expect(await events()).toMatchObject([{ after: { ...after, filedOn } }]);
    expect(JSON.stringify(await events())).not.toContain("w2OwnerAnswers");
  });
});

describe("(c) the same request again", () => {
  it.each(BOX_B)("box b %s: refused, one audit event, the first answers stay", async (ein) => {
    await person(env, "Fil Ed", NY);
    await firstEin(env);
    const { id } = await fileSent(env, { ein, box15: { NY: "blank" } });
    const before = await written(env);
    for (const again of [ein, "on_file"] as const) {
      const res = await tryFile(env, id, { sent: answer(again, { NY: "blank" }) });
      expect([res.statusCode, res.json()]).toMatchObject([409, { error: "invalid_transition" }]);
    }
    expect(await written(env)).toEqual(before);
    expect(before.audit).toHaveLength(1);
    await dailyJob(env);
    await dailyJob(env);
    expect((await written(env)).figures).toEqual(before.figures);
  });
});

describe("(a) the EIN changes", () => {
  it.each(BOX_B)(
    "added, then corrected, before the filing is recorded: box b %s means the corrected one; later changes leave the year as it is",
    async (ein) => {
      const p = await person(env, "Fil Ed", [...NY, ...IL]);
      await firstEin(env);
      await typo(env, EIN_B);
      const b = await companyEin(env);
      const box15: Box15 =
        ein === "on_file" ? { IL: "blank", NY: "ein" } : { IL: "blank", NY: "other" };
      const { id, body } = await fileSent(env, { ein, box15 }, EIN_B);
      expect(body.einAsFiled).toEqual(notice(ein, EIN_B));
      const recorded = { status: "recorded", ct: b, ein: digits(EIN_B) };
      const status = ein === "none" ? "missing" : "not_recorded";
      expect(await filedEin(env, id)).toEqual([
        ein === "on_file" ? recorded : { status, ct: null, ein: null },
      ]);
      const want = expForms([p], shows(ein, EIN_B), printed(box15, EIN_B));
      expect(await allForms(env, [p])).toEqual(want);
      for (const [d, next] of [
        [14, EIN_C],
        [16, EIN_A],
      ] as const) {
        await noon(env, d);
        await typo(env, next);
        expect(await allForms(env, [p])).toEqual(want);
      }
    },
  );
});

describe("(d) a run is voided and the worksheet corrected", () => {
  it.each(PAIRS)("box b %s, box 15 %s: the answers are kept", async (ein, box15) => {
    const p = await person(env, "Fil Ed", NY);
    const [extra] = await insertRuns(env, p.employeeId, [run("2026-06", st("NY"), 4_321)]);
    await firstEin(env);
    const { id } = await fileSent(env, { ein, box15: { NY: box15 } });
    const [identity] = await filedEin(env, id);
    await voidRun(env, extra?.id as number);
    expect(await recompute(env as never, id)).toBe(w3Hash([p]));
    expect(await filedLines(env, id, p.employeeId, 2)).toEqual([
      ["NY", box15 === "ein" ? "ein_default" : null],
    ]);
    expect(await filedEin(env, id)).toEqual([identity, identity]);
    const ids = printed({ NY: box15 });
    expect(await form(env, w3Url())).toEqual(plain([w3Page([p], shows(ein), ids)]));
    expect(await form(env, copyD(p.employeeId))).toEqual(plain(w2Pages(p, shows(ein), ids)));
  });
});

describe("(e) years", () => {
  it.each([
    ["on_file", "none"],
    ["none", "other"],
    ["other", "on_file"],
  ] as const)(
    "2025 recorded with box b %s (no state question) and 2026 with box b %s: each year has its own",
    async (y2025, y2026) => {
      const p = await person(env, "Fil Ed", [run("2025-03", st("NY")), ...NY]);
      await firstEin(env);
      const old = await fileSent(env, { ein: y2025, box15: {}, year: 2025, filedOn: "2026-01-20" });
      expect(old.body.einAsFiled).toEqual(notice(y2025));
      const { body } = await fileSent(env, { ein: y2026, box15: { NY: "blank" } });
      expect(body.einAsFiled).toEqual(notice(y2026));
      const copy = (year: number) => form(env, copyD(p.employeeId, year));
      expect(await copy(2025)).toEqual(plain(w2Pages(p, shows(y2025), {}, 2025)));
      expect(await copy(2026)).toEqual(plain(w2Pages(p, shows(y2026), { NY: null })));
    },
  );

  it.each(BOX_B)("2026 with box b %s; 2027 is recorded without a question", async (ein) => {
    await federalConfig(env, 2027);
    const p = await person(env, "Fil Ed", [...NY, run("2027-01", st("NY"))]);
    await firstEin(env);
    await fileSent(env, { ein, box15: { NY: "blank" } });
    await setClock(env, "2028-01-20T11:00:00Z");
    const id = await file(env, "2028-01-19", 2027);
    expect(await filedLines(env, id, p.employeeId)).toEqual([["NY", "ein_default"]]);
    expect((await filedEin(env, id)).map((r) => [r.status, r.ein])).toEqual([["recorded", A]]);
    expect((await onList(env, p.employeeId)).sources).toEqual({ NY: null });
  });
});

it.each(PAIRS)(
  "(f) box b %s, box 15 %s: no deposit row changes, pending, overdue or deposited",
  async (ein, box15) => {
    await person(env, "Fil Ed", [...NY, run("2026-11", st("NY")), run("2026-12", st("NY"))]);
    await firstEin(env);
    const sync = () => syncDeposits(env.deps, { today: "2027-01-12" });
    await sync();
    await env.t.pglite.exec(
      `UPDATE tax_deposits SET status = 'deposited', deposited_on = '2026-04-15',
              eftps_confirmation = 'SYNTH' WHERE period_start < '2026-10-01'`,
    );
    const deposits = await rowsOf(env, "tax_deposits");
    const statuses = new Set(deposits.map((d) => (JSON.parse(d) as { status: string }).status));
    expect([...statuses].sort()).toEqual(["deposited", "overdue", "pending"]);
    await fileSent(env, { ein, box15: { NY: box15 } });
    await sync();
    expect(await rowsOf(env, "tax_deposits")).toEqual(deposits);
  },
);
