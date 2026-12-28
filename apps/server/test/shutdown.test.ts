/**
 * PAY-312 — stopOnSignals (src/shutdown.ts): what the server does on SIGTERM
 * and SIGINT. Unit tests with a fake process and fake timers; the real process
 * is in server-stop.test.ts. Synthetic data only.
 *
 * Contract: the first signal calls close() once. exit(0) when it resolves;
 * exit(1) when it rejects or when timeoutMs (default 9000) passes first. exit
 * is called once, later signals do nothing. One log line names the signal, one
 * more reports an error or a timeout; an error line has the class name only.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stopOnSignals } from "../src/shutdown.js";

type Signal = "SIGTERM" | "SIGINT";
const SIGNALS: Signal[] = ["SIGTERM", "SIGINT"];
const SECRET = "synthetic-secret-hunter2";

class SyntheticCloseError extends Error {}

/** Records handlers and exit codes; exit returns, so a second call is seen. */
class FakeProcess {
  handlers: Record<Signal, (() => void)[]> = { SIGTERM: [], SIGINT: [] };
  exits: number[] = [];
  on(event: Signal, fn: () => void): this {
    this.handlers[event].push(fn);
    return this;
  }
  exit(code: number): void {
    this.exits.push(code);
  }
  emit(event: Signal): void {
    for (const fn of this.handlers[event]) fn();
  }
}

function setup(timeoutMs?: number) {
  const proc = new FakeProcess();
  const logs: string[] = [];
  let resolve!: () => void;
  let reject!: (err: unknown) => void;
  const closing = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  const close = vi.fn(() => closing);
  stopOnSignals({
    close,
    log: (msg) => logs.push(msg),
    proc,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
  return { proc, logs, close, resolve, reject };
}

/** Let settled promises run their callbacks without moving the clock. */
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("stopOnSignals", () => {
  it("does nothing before a signal", async () => {
    const s = setup();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.proc.handlers.SIGTERM).toHaveLength(1);
    expect(s.proc.handlers.SIGINT).toHaveLength(1);
    expect(s.close).not.toHaveBeenCalled();
    expect(s.proc.exits).toEqual([]);
    expect(s.logs).toEqual([]);
  });

  it.each(SIGNALS)("%s: closes, then exits 0 once close has resolved", async (signal) => {
    const s = setup();
    s.proc.emit(signal);
    await settle();
    expect(s.close).toHaveBeenCalledTimes(1);
    expect(s.proc.exits).toEqual([]);
    expect(s.logs).toHaveLength(1);
    expect(s.logs[0]).toContain(signal);

    s.resolve();
    await settle();
    expect(s.proc.exits).toEqual([0]);

    // The timeout is over with: no second exit, no timeout line.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.proc.exits).toEqual([0]);
    expect(s.logs).toHaveLength(1);
  });

  it.each(SIGNALS)("%s: exits 1 when close rejects, logs the class only", async (signal) => {
    const s = setup();
    s.proc.emit(signal);
    s.reject(new SyntheticCloseError(`cannot reach postgres://app:${SECRET}@db`));
    await settle();
    expect(s.proc.exits).toEqual([1]);
    expect(s.logs).toHaveLength(2);
    expect(s.logs[0]).toContain(signal);
    expect(s.logs[1]).toContain("SyntheticCloseError");
    expect(s.logs.join("\n")).not.toContain(SECRET);
    expect(s.logs.join("\n")).not.toContain("cannot reach");

    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.proc.exits).toEqual([1]);
    expect(s.logs).toHaveLength(2);
  });

  it("never logs a rejection value that is not an Error", async () => {
    const s = setup();
    s.proc.emit("SIGTERM");
    s.reject(SECRET);
    await settle();
    expect(s.proc.exits).toEqual([1]);
    expect(s.logs).toHaveLength(2);
    expect(s.logs.join("\n")).not.toContain(SECRET);
  });

  it.each([
    ["the default 9000 ms", undefined, 9000],
    ["a given timeoutMs", 250, 250],
  ])("exits 1 after %s when close hangs", async (_name, timeoutMs, expected) => {
    const s = setup(timeoutMs);
    // The time counts from the signal, not from the start of the server.
    await vi.advanceTimersByTimeAsync(60_000);
    s.proc.emit("SIGTERM");
    await vi.advanceTimersByTimeAsync(expected - 1);
    expect(s.proc.exits).toEqual([]);
    expect(s.logs).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.proc.exits).toEqual([1]);
    expect(s.logs).toHaveLength(2);
  });

  it("a close that resolves after the timeout does not exit again", async () => {
    const s = setup();
    s.proc.emit("SIGTERM");
    await vi.advanceTimersByTimeAsync(9000);
    s.resolve();
    await settle();
    expect(s.proc.exits).toEqual([1]);
    expect(s.logs).toHaveLength(2);
  });

  // An unhandled rejection here would also fail the vitest run.
  it("a close that rejects after the timeout does not exit or log again", async () => {
    const s = setup();
    s.proc.emit("SIGTERM");
    await vi.advanceTimersByTimeAsync(9000);
    s.reject(new SyntheticCloseError(SECRET));
    await settle();
    expect(s.proc.exits).toEqual([1]);
    expect(s.logs).toHaveLength(2);
    expect(s.logs.join("\n")).not.toContain(SECRET);
  });

  it.each([
    ["SIGTERM", "SIGTERM"],
    ["SIGTERM", "SIGINT"],
    ["SIGINT", "SIGTERM"],
    ["SIGINT", "SIGINT"],
  ] as [Signal, Signal][])("%s, then %s: the later signal does nothing", async (first, later) => {
    const s = setup();
    s.proc.emit(first);
    await vi.advanceTimersByTimeAsync(8000);
    s.proc.emit(later); // must not restart the 9 seconds
    await settle();
    expect(s.close).toHaveBeenCalledTimes(1);
    expect(s.proc.exits).toEqual([]);
    expect(s.logs).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.proc.exits).toEqual([1]);

    s.proc.emit(later);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.close).toHaveBeenCalledTimes(1);
    expect(s.proc.exits).toEqual([1]);
    expect(s.logs).toHaveLength(2);
  });

  it("uses the real process when no proc is given", async () => {
    const handlers = new Map<string | symbol, () => void>();
    vi.spyOn(process, "on").mockImplementation(((event: string | symbol, fn: () => void) => {
      handlers.set(event, fn);
      return process;
    }) as typeof process.on);
    const exit = vi.spyOn(process, "exit").mockImplementation((() => {}) as typeof process.exit);
    const close = vi.fn(async () => {});
    stopOnSignals({ close, log: () => {} });
    expect([...handlers.keys()]).toEqual(expect.arrayContaining(SIGNALS));

    handlers.get("SIGTERM")?.();
    await settle();
    expect(close).toHaveBeenCalledTimes(1);
    expect(exit.mock.calls).toEqual([[0]]);
  });
});
