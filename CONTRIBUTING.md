# Contributing

Thanks for your interest in contributing! This document covers the dev setup,
the checks every PR must pass, and what to expect in review.

## Dev setup

Prereqs: Node ≥ 22, pnpm 11 (`npm install -g pnpm`), Docker (for Postgres).

```sh
pnpm install

# Postgres for dev (the example compose db service works standalone)
mkdir -p secrets && echo payroll > secrets/db-password
docker compose -f compose.example.yml up -d db

# Migrations
DATABASE_URL=postgres://payroll:payroll@localhost:5432/payroll pnpm db:migrate

# Dev servers — API on :8927, web on :5173 (proxying /api → :8927)
pnpm dev
```

## Checks (all must be green before merge)

```sh
pnpm biome check        # lint/format — CI gates on 0 errors (complexity ≤ 15)
pnpm -r run typecheck   # tsc / vue-tsc across all packages
pnpm test               # unit tests across the workspace (vitest)
```

Run tests for a single package while iterating:

```sh
pnpm --filter @payroll/server test
pnpm --filter @payroll/engine test
```

End-to-end tests use an **ephemeral** stack (in-memory PGlite, no external
services) and must also pass:

```sh
pnpm --filter @payroll/e2e e2e
```

(The nightly e2e against a live QA deployment requires our self-hosted runner
and is not expected to run on forks — it skips cleanly there.)

### Clock-shift run (the first year without tax tables)

The `clock-shift` CI job runs the server tests (in two halves, side by side) and
the browser journeys with the clock moved to Jan 2
of the first year that has no bundled federal tax tables: the year after the
latest one in `BUNDLED_FEDERAL_TAX_YEARS` (`packages/db/src/seed.ts`). It
catches code and tests that assume "this year has tables" before January
does. `scripts/clock-target.mjs` prints the shift in whole days and the target
date; `scripts/clock-shift.mjs` adds those days to the real clock in every
vitest worker (the server `vitest.config.ts` preloads it, and it does nothing
while `PAYROLL_CLOCK_SHIFT_DAYS` is unset). To run it locally (bash or zsh):

```sh
pnpm -r run build
pnpm test:clock-shift
set -a; eval "$(node scripts/clock-target.mjs)"; set +a
pnpm --filter @payroll/server exec vitest run test/clock-shift.proof.test.ts --reporter=verbose
pnpm --filter @payroll/server exec vitest run
unset PAYROLL_CLOCK_SHIFT_DAYS PAYROLL_CLOCK_TARGET
```

Do not also put `scripts/clock-shift.mjs` in `NODE_OPTIONS` for vitest. The
same path loads only once (Node caches the module, so there is no double
shift), but a different path or URL to it, such as a copy, loads a second time
and throws instead of shifting twice.

### Mutation testing (test strength on the money path)

[StrykerJS](https://stryker-mutator.io/) makes small changes ("mutants") to the
code — flips `<` to `<=`, `+` to `-`, drops a branch — and re-runs the tests.
A mutant that no test catches ("survived") marks a behavior the tests do not
pin down. It covers the withholding engine and the server's `deposits/` and
`filings/` modules:

```sh
pnpm mutation:engine            # packages/engine/src — seconds
pnpm mutation:server-deposits   # apps/server/src/deposits — hours from scratch
pnpm mutation:server-filings    # apps/server/src/filings — hours from scratch
```

To mutate only some lines (what a PR changed), set `STRYKER_MUTATE`, e.g.
`STRYKER_MUTATE="src/filings/service.ts:120-180" pnpm mutation:server-filings`.
`STRYKER_SHARD="2/5"` runs one shard of a module, as CI does.

The server targets are defined in `apps/server/stryker.targets.mjs`: per module,
the `mutate` glob, the test suites to run (`testFiles`, as globs) and the
thresholds. Name a new suite after its module (`*deposit*`, `*filing*`,
`*940*`, …) and it is picked up. A suite that imports `src/deposits` or
`src/filings` but matches no glob fails CI (`pnpm check:mutation-globs`, verify
job) — add a glob for it rather than letting the score drop silently.

Extra flags pass through to `stryker run`, e.g. `pnpm mutation:engine --force`
(re-test every mutant) or `--mutate "src/filings/service.ts"` (one file).
Runs are incremental: `reports/stryker-incremental*.json` in each package
(one per server target) holds the last result, and only mutants whose code or
covering tests changed are re-tested.

Reading the report — open `reports/mutation/index.html` in `packages/engine/`,
or `reports/mutation-deposits/` / `reports/mutation-filings/` in `apps/server/`:

- **Killed** — a test failed with the mutant in place. Good.
- **Survived** — every covering test still passed. A test gap, unless the
  mutant is equivalent (behaves the same as the original).
- **No coverage** — no test runs that line at all.
- **Timeout** — the mutant caused a hang (e.g. an endless loop); counts as
  detected.
- **Mutation score** = (killed + timeout) / all valid mutants.

Each target sets `thresholds.break` a little below its recorded baseline;
a score below it fails the run. The
`mutation` workflow runs weekly and on demand (Actions → mutation → Run
workflow), not on PRs, and uploads the HTML report as an artifact.

A full run splits each server module into `shards` parallel jobs
(`stryker.targets.mjs`), because a whole module, and even one large file, no
longer fits GitHub's 6-hour job limit. Large files are cut into line ranges
only between top-level statements: Stryker skips a mutant that crosses a range
edge, and no mutant spans two top-level statements, so these cuts drop
nothing. A `score (<target>)` job then
scores the module from all shard reports against its break threshold; a
missing shard report fails it. Each shard report is first cut down to the files
and ranges that shard owns: Stryker's incremental file carries mutants the
shard tested on an earlier run, even after they moved to another shard. To check a branch, run the workflow on that
branch with `since` set to `origin/main`: only the changed lines of mutated
files are tested, each target against its own threshold. Stryker mutates a
node only when it lies wholly inside a changed range, so a one-line edit
inside a block does not mutate the block or a multi-line condition around it;
the weekly full run covers those. A failed scheduled
run opens (or comments on) the "Weekly mutation run failed" issue.

Note: `patches/@stryker-mutator__vitest-runner@10.0.0.patch` makes the runner
run whole test files (every test in each file that covers a mutant) instead of
filtering by test name. Upstream's name filter never matches under Vitest 5
(every mutant looked "survived"), and the server's integration tests share
state between `it` blocks, so a filtered subset fails for reasons unrelated to
the mutant. Revisit when upgrading Stryker.

The runner also forces Vitest's `threads` pool, where the clock-shift preload
(`execArgv` in `apps/server/vitest.config.ts`) makes every worker fail at
start. Server mutation runs therefore use `apps/server/vitest.mutation.config.ts`,
the same config without the preload, and refuse to start while
`PAYROLL_CLOCK_SHIFT_DAYS` is set. Tests in a mutation target must find files
outside `apps/server` from the workspace root (`workspaceRoot` in
`test/helpers.ts`), not with a fixed `../..`: a Stryker sandbox copies only
`apps/server`.

## PR expectations

- Green CI is required: Biome 0 errors, typecheck clean, unit tests and
  ephemeral e2e passing.
- Keep changes focused; one logical change per PR.
- **Big changes start as an issue.** If your change alters behavior, data
  model, or architecture, open an issue first to discuss the design before
  writing code.
- Don't commit secrets, real personal data, or environment-specific
  configuration — the repo is deliberately deployable by anyone.
- Money handling rules are strict (NUMERIC to the cent, rounding defined once
  in `packages/engine`) — follow the existing patterns.

## CI workflows and the self-hosted runner

This repo is public, and one workflow (`e2e-nightly.yml`) runs on a
**self-hosted runner** on the maintainers' private network, label `qa-e2e`.
Code that runs on that runner runs on a machine inside that network. A pull
request from a fork carries code the maintainers have not reviewed, so fork
code must never reach that runner. The rules:

- **Self-hosted jobs run only on `schedule` or `workflow_dispatch`.** A
  workflow with `runs-on: [self-hosted, qa-e2e]` (or any self-hosted runner)
  may have no other trigger. Never add `pull_request`, `pull_request_target`,
  any other `pull_request_*` event, `workflow_run`, `workflow_call` or `push`
  to it. If a change needs a PR check, put that job in a separate workflow on
  a GitHub-hosted runner (`ubuntu-latest`).
- **CI fails a PR that breaks this.**
  `pnpm check:workflow-runners` (CI verify job, script
  `scripts/check-workflow-runners.mjs`) parses each workflow file. If a
  workflow has any trigger other than `schedule` / `workflow_dispatch`, every
  job in it must use one literal GitHub-hosted label (`ubuntu-*`,
  `windows-*`, `macos-*`). It fails on a self-hosted label, a label list, a
  runner group, a `${{ }}` expression, a job-level `uses:` (a reusable
  workflow picks its own runner), or a YAML `<<` merge key. A PR with a red
  check is never merged.
- **The check does not stop a fork PR on its own.** On a `pull_request`
  event GitHub runs the workflow files from the PR itself, so a fork PR can
  add a trigger to `e2e-nightly.yml`, or edit the check, and that run would
  start at once. The check turns such a change red so it is not **merged**;
  the approval setting below stops it from **running**.
- **Fork workflows need approval.** The repository setting *Settings →
  Actions → General → Approval for running fork pull request workflows from
  contributors* stays on **Require approval for all external contributors**
  (older GitHub versions label it *Fork pull request workflows from outside
  collaborators → Require approval for all outside collaborators*). A
  maintainer reads a fork PR's changes — every file under `.github/`,
  `scripts/check-workflow-runners.*` and the `package.json` scripts first —
  before approving its workflows to run.
- **Workflow changes get extra review.** In any PR that edits
  `.github/workflows/` or the check, a reviewer reads every `on:` and
  `runs-on:` line, and any job that checks out a PR's head commit while it
  has repository write access.
- **The runner keeps only its own labels.** Never give the self-hosted runner
  a label that looks like a GitHub-hosted one (`ubuntu-latest` and similar);
  the check trusts those names.

The runner itself (host, service, one-time setup) is described in
[`docs/qa.md`](docs/qa.md#nightly-e2e).

## License

By contributing, you agree that your contributions are licensed under the
project's [AGPL-3.0 license](LICENSE).
