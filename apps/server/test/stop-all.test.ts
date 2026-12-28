/**
 * PAY-312 — stopAll (src/shutdown.ts): the two schedulers stop at the same
 * time, and one that fails does not cut the other off.
 */

import { describe, expect, it, vi } from "vitest";
import { stopAll } from "../src/shutdown.js";

function deferred() {
  let resolve!: () => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Longer than any chain of settled promises in stopAll. */
const turn = () => new Promise((resolve) => setImmediate(resolve));

/** Starts stopAll and records when it settles; never an unhandled rejection. */
function run(stops: (() => Promise<void>)[]) {
  const state = { settled: false };
  const done = stopAll(stops);
  const mark = () => {
    state.settled = true;
  };
  done.then(mark, mark);
  return { done, state };
}

describe("stopAll", () => {
  it("resolves for an empty list", async () => {
    await expect(stopAll([])).resolves.toBeUndefined();
  });

  it("starts every stop once, before any has ended, and waits for the last", async () => {
    const first = deferred();
    const second = deferred();
    const stops = [vi.fn(() => first.promise), vi.fn(() => second.promise)];
    const { done, state } = run(stops);
    await turn();
    for (const stop of stops) expect(stop).toHaveBeenCalledTimes(1);

    second.resolve();
    await turn();
    expect(state.settled).toBe(false);
    first.resolve();
    await expect(done).resolves.toBeUndefined();
  });

  it.each([0, 1])("when stop %i rejects it waits for the other, then rejects", async (index) => {
    const error = new Error("synthetic stop failure");
    const failing = deferred();
    const other = deferred();
    const stops = [() => other.promise, () => other.promise];
    stops[index] = () => failing.promise;
    const { done, state } = run(stops);

    failing.reject(error);
    await turn();
    expect(state.settled).toBe(false);
    other.resolve();
    await expect(done).rejects.toBe(error);
  });

  it("a stop that throws at once does not keep the next one from running", async () => {
    const error = new Error("synthetic stop failure");
    const other = deferred();
    const next = vi.fn(() => other.promise);
    const throwing = (): Promise<void> => {
      throw error;
    };
    const { done, state } = run([throwing, next]);
    await turn();
    expect(next).toHaveBeenCalledTimes(1);
    expect(state.settled).toBe(false);
    other.resolve();
    await expect(done).rejects.toBe(error);
  });
});
