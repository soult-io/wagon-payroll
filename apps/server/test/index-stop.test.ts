/**
 * PAY-312 — how src/index.ts wires the stop, with the schedulers on. The
 * schedulers and buildApp are mocks (pg-boss needs a real Postgres); the HTTP
 * server is a real, small Fastify app and shutdown.ts is the real one. Every
 * query fails, so the backfills fail, which never stops the start. process.on and process.exit are spies: a signal is a call of
 * the handler that index.ts installed. Synthetic data only.
 */

import { once } from "node:events";
import { get, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";
import { trackHandlers } from "../src/running-handlers.js";

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const mocks = vi.hoisted(() => ({
  buildApp: vi.fn(),
  startScheduler: vi.fn(),
  startRecurring: vi.fn(),
  select: vi.fn(),
}));

vi.mock("../src/app.js", () => ({ buildApp: mocks.buildApp }));
vi.mock("../src/payroll/scheduler.js", () => ({ startScheduler: mocks.startScheduler }));
vi.mock("../src/contractors/scheduler.js", () => ({
  startRecurringInvoiceScheduler: mocks.startRecurring,
}));
/** Lets everything that is ready to run do so. */
async function turns(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

let app: FastifyInstance;
let listened: ReturnType<typeof deferred<void>>;
let request: {
  begun: ReturnType<typeof deferred<void>>;
  answer: ReturnType<typeof deferred<void>>;
};
let signals: Map<string, () => void>;
let exits: unknown[];
let exited: ReturnType<typeof deferred<void>>;

/** A scheduler whose stop() ends when the test says so. */
function scheduler() {
  const stopped = deferred();
  return { stopped, stop: vi.fn(() => stopped.promise), syncSchedules: vi.fn(async () => {}) };
}

/** A start function that waits; `called` resolves when index.ts calls it. */
function pendingStart(mock: ReturnType<typeof vi.fn>) {
  const called = deferred();
  const result = deferred<unknown>();
  mock.mockImplementation(() => {
    called.resolve();
    return result.promise;
  });
  return { called: called.promise, result };
}

/** Run src/index.ts anew. */
const boot = () => import("../src/index.js");

function signal(): void {
  const handler = signals.get("SIGTERM");
  if (!handler) throw new Error("no SIGTERM handler");
  handler();
}

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("SCHEDULER_ENABLED", "true");
  vi.stubEnv("RECURRING_SCHEDULER_ENABLED", "true");
  signals = new Map();
  exits = [];
  exited = deferred();
  listened = deferred();
  request = { begun: deferred(), answer: deferred() };

  const on = process.on.bind(process);
  vi.spyOn(process, "on").mockImplementation(((event: string, fn: () => void) => {
    if (event !== "SIGTERM" && event !== "SIGINT") return on(event, fn);
    signals.set(event, fn);
    return process;
  }) as typeof process.on);
  vi.spyOn(process, "exit").mockImplementation(((code: unknown) => {
    exits.push(code);
    exited.resolve();
  }) as typeof process.exit);

  app = Fastify();
  const handlers = trackHandlers(app);
  app.get("/held", async () => {
    request.begun.resolve();
    await request.answer.promise;
    return "answered";
  });
  const listen = app.listen.bind(app) as (opts: object) => Promise<string>;
  vi.spyOn(app, "listen").mockImplementation((async (opts: object) => {
    const address = await listen(opts);
    listened.resolve();
    return address;
  }) as never);
  const config = loadConfig({
    host: "127.0.0.1",
    port: 0,
    secretsDir: join(tmpdir(), "pay-312-no-secrets"),
  });
  mocks.buildApp.mockResolvedValue({ app, config, db: { select: mocks.select }, handlers });
  mocks.select.mockImplementation(() => {
    throw new Error("synthetic: no database");
  });
});

afterEach(async () => {
  request.answer.resolve();
  await app.close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const mock of Object.values(mocks)) mock.mockReset();
});

describe("a stop signal while the server starts", () => {
  it("during a backfill: exits 0 at once and starts nothing", async () => {
    const called = deferred();
    const answer = deferred<unknown[]>();
    const query = { from: () => query, where: () => query, limit: () => answer.promise };
    mocks.select.mockImplementationOnce(() => {
      called.resolve();
      return query;
    });
    await boot();
    await called.promise;
    signal();
    await exited.promise;
    expect(exits).toEqual([0]);

    answer.reject(new Error("synthetic: no database"));
    await turns();
    expect(mocks.startScheduler).not.toHaveBeenCalled();
    expect(mocks.startRecurring).not.toHaveBeenCalled();
    expect(app.listen).not.toHaveBeenCalled();
    expect(exits).toEqual([0]);
  });

  it("while startScheduler is pending: waits for it, stops it, starts nothing more", async () => {
    const payroll = scheduler();
    const starting = pendingStart(mocks.startScheduler);
    await boot();
    await starting.called;
    signal();
    await turns();
    expect(exits).toEqual([]);
    expect(payroll.stop).not.toHaveBeenCalled();

    starting.result.resolve(payroll);
    await turns();
    expect(payroll.stop).toHaveBeenCalledTimes(1);
    expect(exits).toEqual([]); // its stop is awaited too
    payroll.stopped.resolve();
    await exited.promise;
    await turns();
    expect(exits).toEqual([0]);
    expect(mocks.startRecurring).not.toHaveBeenCalled();
    expect(app.listen).not.toHaveBeenCalled();
  });

  it("a start that fails during the stop does not end the process early", async () => {
    const payroll = scheduler();
    mocks.startScheduler.mockResolvedValue(payroll);
    const starting = pendingStart(mocks.startRecurring);
    await boot();
    await starting.called;
    signal();
    starting.result.reject(new Error("synthetic start failure"));
    await turns();
    expect(payroll.stop).toHaveBeenCalledTimes(1);
    expect(exits).toEqual([]);

    payroll.stopped.resolve();
    await exited.promise;
    await turns();
    expect(exits).toEqual([0]);
    expect(app.listen).not.toHaveBeenCalled();
  });

  it("without a signal a start that fails still exits 1", async () => {
    mocks.startScheduler.mockRejectedValue(new Error("synthetic start failure"));
    await boot();
    await exited.promise;
    expect(exits).toEqual([1]);
  });
});

describe("a stop signal while the server runs", () => {
  /** Boot with both schedulers up and the server listening. */
  async function running() {
    const payroll = scheduler();
    const recurring = scheduler();
    mocks.startScheduler.mockResolvedValue(payroll);
    mocks.startRecurring.mockResolvedValue(recurring);
    await boot();
    await Promise.race([listened.promise, exited.promise]);
    await turns();
    expect(exits).toEqual([]);
    return { payroll, recurring };
  }

  it("tells both schedulers and the server at once, although a request is running", async () => {
    const { payroll, recurring } = await running();
    const { port } = app.server.address() as AddressInfo;
    const req = get({ host: "127.0.0.1", port, path: "/held", agent: false });
    const answered = once(req, "response") as Promise<[IncomingMessage]>;
    await request.begun.promise;

    signal();
    await turns();
    expect(payroll.stop).toHaveBeenCalledTimes(1);
    expect(recurring.stop).toHaveBeenCalledTimes(1);
    expect(app.server.listening).toBe(false);
    expect(exits).toEqual([]);

    request.answer.resolve();
    const [res] = await answered;
    expect(res.statusCode).toBe(200);
    res.resume();
    await once(res, "end");
    payroll.stopped.resolve();
    await turns();
    expect(exits).toEqual([]); // the other one is still stopping
    recurring.stopped.resolve();
    await exited.promise;
    expect(exits).toEqual([0]);
  });

  it("a schedule edit reaches pg-boss before the stop, not during it", async () => {
    const { payroll, recurring } = await running();
    const [deps] = mocks.buildApp.mock.calls[0] ?? [];
    const { onScheduleChange } = deps as { onScheduleChange: () => Promise<void> };
    await onScheduleChange();
    expect(payroll.syncSchedules).toHaveBeenCalledTimes(1);

    signal();
    await onScheduleChange();
    expect(payroll.syncSchedules).toHaveBeenCalledTimes(1);
    payroll.stopped.resolve();
    recurring.stopped.resolve();
    await exited.promise;
    expect(exits).toEqual([0]);
  });
});
