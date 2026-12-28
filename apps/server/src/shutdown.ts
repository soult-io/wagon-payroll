/**
 * PAY-312: a clean stop. As process 1 in the container, node ignores SIGTERM
 * without a handler, and Docker kills it after 10 seconds. A job or a mail can
 * then be cut off in the middle; a mail sent but not yet marked as sent goes
 * out again after the restart.
 */

import { errorClass } from "./filings/shared.js";

interface StopOptions {
  /** Everything to finish and close before the process ends. */
  close: () => Promise<void>;
  log: (msg: string) => void;
  /** Below Docker's 10 seconds. */
  timeoutMs?: number;
  proc?: { on(event: "SIGTERM" | "SIGINT", fn: () => void): unknown; exit(code: number): void };
}

/** On the first SIGTERM or SIGINT: close, then exit 0; exit 1 on an error or after `timeoutMs`. */
export function stopOnSignals({ close, log, timeoutMs = 9000, proc = process }: StopOptions): void {
  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) return;
    stopping = true;
    log(`${signal}: stopping`);
    let ended = false;
    const end = (code: number, problem?: string) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      if (problem !== undefined) log(problem);
      proc.exit(code);
    };
    const timer = setTimeout(() => end(1, `stop not finished after ${timeoutMs} ms`), timeoutMs);
    close().then(
      () => end(0),
      // The class only: a database error names the query and its parameters.
      (err: unknown) => end(1, `stop failed (${errorClass(err)})`),
    );
  };
  proc.on("SIGTERM", () => stop("SIGTERM"));
  proc.on("SIGINT", () => stop("SIGINT"));
}

/** Stops all at the same time and waits for every one, also when one fails; then throws its error. */
export async function stopAll(stops: readonly (() => Promise<void>)[]): Promise<void> {
  const results = await Promise.allSettled(stops.map(async (stop) => stop()));
  const failed = results.find((r) => r.status === "rejected");
  if (failed) throw failed.reason;
}
