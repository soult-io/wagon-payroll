/**
 * PAY-316 PR 1 — rule G: from 2026 an electronic employee is owed a W-2 until
 * it was posted with its notice or handed over on paper, so a hold on it is
 * still reported to the admins. payroll-calc-auditor, fail-first on fc4c1ef1;
 * rules in pay-316-harness.ts. The implementer may not edit this file.
 * Synthetic data only. "guard:" = green before the change too.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  type Env222,
  furnish,
  hold,
  holdMail,
  METHODS,
  run,
  setPii,
  UNREADABLE,
  visible,
} from "./pay-222-harness.js";
import { clearMail } from "./pay-295-harness.js";
import {
  boot316,
  electronic,
  fileIt,
  give,
  goTo,
  onPaper,
  type Person,
  reset316,
  withdraw,
} from "./pay-316-harness.js";
import { st } from "./w2-state-oracle.js";

let env: Env222;
beforeAll(async () => {
  env = await boot316();
}, 180_000);
afterAll(async () => env.close());
beforeEach(async () => reset316(env));

/** Whether the admins' warning of `today` names `p`, whose W-2 is on hold (unreadable SSN). */
async function warned(p: Person, today = "2027-01-20"): Promise<boolean> {
  await setPii(env, p.employeeId, { taxId: UNREADABLE });
  await clearMail(env);
  await (await hold()).sendW2HoldWarnings(env.deps, { today });
  const mails = (await holdMail(env)).map((m) => visible(m.bodyHtml));
  return mails.some((text) => text.includes(p.name));
}
const GIVEN = ["portal_notice", "paper_handed"];

describe("8. electronic, 2026", () => {
  it.each(METHODS.map((m) => [GIVEN.includes(m) ? "guard: " : "", m] as const))(
    "%sonly %s on record",
    async (_g, method) => {
      const ann = await electronic(env, "Ann Online");
      await furnish(env, ann.employeeId, method);
      expect(await warned(ann)).toBe(!GIVEN.includes(method));
    },
  );

  it("printed through the app, then the year is filed: owed, and named", async () => {
    const ann = await electronic(env, "Ann Online");
    await give(env, ann, "admin_print");
    await fileIt(env);
    expect(await warned(ann)).toBe(true);
    expect((await (await hold()).w2HoldStatus(env.t.db, 2026))?.owed).toBe(1);
  });

  it("guard: no W-2 on record: named", async () => {
    expect(await warned(await electronic(env, "Ann Online"))).toBe(true);
  });
});

describe("8. as before", () => {
  it("guard: a paper employee with a print is not owed", async () => {
    const pat = await onPaper(env, "Pat Paper");
    await give(env, pat, "admin_print");
    expect(await warned(pat)).toBe(false);
  });

  it("guard: printed, then the consent is withdrawn: on paper, so not owed", async () => {
    const ann = await electronic(env, "Ann Online");
    await give(env, ann, "admin_print");
    await goTo(env, 9);
    await withdraw(env, ann);
    expect(await warned(ann)).toBe(false);
  });

  it.each([
    ["a print", false, true],
    ["nothing", true, false],
  ])("guard: 2025, electronic with %s on record: named: %s", async (_n, isNamed, printed) => {
    const ann = await electronic(env, "Ann Online", [run("2025-03", st("TX", "none"), 0)]);
    if (printed) await furnish(env, ann.employeeId, "admin_print", 2025);
    expect(await warned(ann, "2026-01-20")).toBe(isNamed);
  });
});
