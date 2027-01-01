/**
 * PAY-195: the app looks the same whatever the system's color scheme, so no web
 * source asks for that scheme. Tested from the server suite (the web app has no
 * test runner). In a browser: e2e/tests/light-only.spec.ts.
 */

import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { workspaceRoot } from "./helpers.js";

const WEB = resolve(workspaceRoot(dirname(fileURLToPath(import.meta.url))), "apps/web/src");

it("no file in apps/web/src contains prefers-color-scheme", () => {
  const files = readdirSync(WEB, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => resolve(entry.parentPath, entry.name));
  expect(files).toContain(resolve(WEB, "style.css"));
  expect(files).toContain(resolve(WEB, "components/W2AsFiledQuestion.vue"));
  expect(files.filter((f) => readFileSync(f, "utf8").includes("prefers-color-scheme"))).toEqual([]);
});
