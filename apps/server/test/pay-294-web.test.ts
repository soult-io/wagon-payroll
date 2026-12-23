/**
 * PAY-294: when the filing page says that W-2s already given out keep their
 * state number. The changed sentences are asserted in
 * pay-222-p2-pr2-web.test.ts. Written before the change (against origin/main
 * 8ac60ea). The web app has no test runner, so its pure lib is tested here
 * and the page wiring is read from the source.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT } from "./pay-222-harness.js";

type Given = { state: string; otherChange: boolean };

async function kept(given: readonly Given[], state: string | null): Promise<boolean> {
  const mod = (await import(resolve(ROOT, "apps/web/src/lib/w2-filing.ts"))) as {
    box15MissingKept?: (g: readonly Given[], s: string | null) => boolean;
  };
  if (!mod.box15MissingKept) throw new Error("w2-filing.ts has no box15MissingKept");
  return mod.box15MissingKept(given, state);
}

const CA: Given = { state: "CA", otherChange: false };
const CA_CHANGED: Given = { state: "CA", otherChange: true };
const NC: Given = { state: "NC", otherChange: false };

describe("box15MissingKept", () => {
  it.each<[string, Given[], string | null, boolean]>([
    ["a given W-2 with the number and no other change", [CA], "CA", true],
    ["one kept among changed and other-state ones", [CA_CHANGED, NC, CA], "CA", true],
    ["its other boxes changed", [CA_CHANGED], "CA", false],
    ["another state only", [NC], "CA", false],
    // Neither entry alone is enough: state and otherChange must be the same entry's.
    ["CA changed, NC kept", [CA_CHANGED, NC], "CA", false],
    ["nothing given", [], "CA", false],
    ["no state is missing its number", [CA], null, false],
  ])("%s", async (_name, given, state, want) => {
    expect(await kept(given, state)).toBe(want);
  });

  it("the filing page uses it for the box 15 sentence", () => {
    const view = readFileSync(
      resolve(ROOT, "apps/web/src/views/admin/AdminFilingDetailView.vue"),
      "utf8",
    ).replace(/\s+/g, " ");
    expect(view).toMatch(/box15MissingKept\( ?stateNumberGiven\.value, box15MissingState\.value/);
  });
});
