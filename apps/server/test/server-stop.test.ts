/**
 * PAY-312 — the real entry point (src/index.ts) as a child process: it ends
 * itself on SIGTERM and SIGINT, without cutting work off. "By itself" = an exit code and no signal: as
 * process 1 in the container the default action of a signal does not apply, so
 * a child that dies of the signal is a server that Docker has to kill.
 *
 * `node --import tsx` keeps it one process, so the signal reaches the server
 * and not a wrapper. NODE_ENV=test turns both schedulers off. No Postgres:
 * the database is a closed port, a fake that answers with an error or holds the
 * connection, or PGlite behind a small wire server. Synthetic data only.
 *
 * Time limits use timers, not Date, so the shifted-clock job does not matter.
 */

import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { Agent, get, type IncomingMessage, request } from "node:http";
import { type AddressInfo, connect, createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, it } from "vitest";
import { runMigrations } from "./helpers.js";

const SERVER_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const HOST = "127.0.0.1";
/** Only the start may be slow; GitHub runs about 6 times slower than a Mac. */
const START_LIMIT_MS = 90_000;
const TEST_LIMIT_MS = 120_000;
/** Below the 9 s timeout of stopOnSignals: a stop that hangs fails here. */
const STOP_LIMIT_MS = 5_000;
const EARLY_STOP_LIMIT_MS = 2_000;
/** The total limit of a stop; one that takes longer exits with code 1. */
const TOTAL_LIMIT_MS = 9_000;
/** How long the request in flight is held after the signal. */
const HOLD_MS = 3_000;
/** Nothing listens on port 1: every connection is refused. */
const CLOSED_PORT = 1;

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function within<T>(what: string, ms: number, promise: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what}: not within ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([promise, limit]);
  } finally {
    clearTimeout(timer);
  }
}

interface Exit {
  code: number | null;
  signal: NodeJS.Signals | null;
}

class ServerProcess {
  output = "";
  readonly exited: Promise<Exit>;
  /** Exited, and all of its output is read. */
  readonly closed: Promise<Exit>;
  private readonly child: ChildProcess;
  private readonly waiting = new Set<() => void>();

  constructor(dbPort: number) {
    this.child = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
      cwd: SERVER_DIR,
      stdio: ["ignore", "pipe", "pipe"],
      // A closed list: nothing of the developer's or the runner's environment
      // (NODE_OPTIONS, SMTP_*, SCHEDULER_ENABLED) reaches the server.
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        TMPDIR: tmpdir(),
        NODE_ENV: "test",
        LOG_LEVEL: "info",
        HOST,
        PORT: "0", // the system picks a free port; the log names it
        BASE_URL: `http://${HOST}`,
        SECRETS_DIR: join(tmpdir(), "pay-312-no-secrets"),
        DB_HOST: HOST,
        DB_PORT: String(dbPort),
        EMAIL_MODE: "log",
      },
    });
    cleanups.push(() => this.child.kill("SIGKILL"));
    const read = (chunk: Buffer) => {
      this.output += chunk.toString();
      for (const check of this.waiting) check();
    };
    this.child.stdout?.on("data", read);
    this.child.stderr?.on("data", read);
    this.exited = new Promise((res, rej) => {
      this.child.once("error", rej);
      this.child.once("exit", (code, signal) => res({ code, signal }));
    });
    this.closed = new Promise((res) => {
      this.child.once("close", (code, signal) => res({ code, signal }));
    });
  }

  /** `promise`, or an error with the output when the process ends before it. */
  whileRunning<T>(what: string, ms: number, promise: Promise<T>): Promise<T> {
    const ended = this.exited.then((exit): never => {
      throw new Error(`ended before ${what}: ${JSON.stringify(exit)}\n${this.output}`);
    });
    return within(what, ms, Promise.race([promise, ended]));
  }

  /** The first match in the output. */
  async outputMatch(pattern: RegExp, ms: number): Promise<RegExpExecArray> {
    let check = () => {};
    const found = new Promise<RegExpExecArray>((res) => {
      check = () => {
        const match = pattern.exec(this.output);
        if (match) res(match);
      };
    });
    this.waiting.add(check);
    check();
    try {
      return await this.whileRunning(`output ${pattern}`, ms, found);
    } finally {
      this.waiting.delete(check);
    }
  }

  /** Wait until it listens and /health answers; returns the port. */
  async ready(): Promise<number> {
    const match = await this.outputMatch(
      /listening at http:\/\/127\.0\.0\.1:(\d+)/,
      START_LIMIT_MS,
    );
    const port = Number(match[1]);
    await health(port, false);
    return port;
  }

  kill(signal: "SIGTERM" | "SIGINT"): void {
    expect(this.child.kill(signal)).toBe(true);
  }
}

/** GET /health must answer 200; returns the socket it used. */
async function health(port: number, agent: Agent | false): Promise<Socket> {
  const req = get({ host: HOST, port, path: "/health", agent });
  const answer = once(req, "response") as Promise<[IncomingMessage]>;
  const [res] = await within("GET /health", START_LIMIT_MS, answer);
  const { socket } = res;
  res.resume();
  await once(res, "end");
  expect(res.statusCode).toBe(200);
  return socket;
}

/**
 * Speaks just enough Postgres to refuse a login (an ErrorResponse message). In
 * hold mode it accepts the connection and stays silent until release().
 */
class FakePostgres {
  private readonly server: Server;
  private readonly held = new Set<Socket>();
  private onHeld: () => void = () => {};
  /** Resolves when the first connection is held. */
  readonly firstHeld = new Promise<void>((res) => {
    this.onHeld = res;
  });

  constructor(public hold: boolean) {
    this.server = createServer((socket) => {
      socket.on("error", () => {});
      socket.once("close", () => this.held.delete(socket));
      socket.once("data", () => {
        if (!this.hold) return FakePostgres.refuse(socket);
        this.held.add(socket);
        this.onHeld();
      });
    });
    cleanups.push(() => {
      for (const socket of this.held) socket.destroy();
      this.server.close();
    });
  }

  async listen(): Promise<number> {
    this.server.listen(0, HOST);
    await once(this.server, "listening");
    return (this.server.address() as AddressInfo).port;
  }

  release(): void {
    this.hold = false;
    for (const socket of this.held) FakePostgres.refuse(socket);
  }

  private static refuse(socket: Socket): void {
    const fields = Buffer.from("SFATAL\0VFATAL\0C28000\0Msynthetic refusal\0\0");
    const head = Buffer.alloc(5);
    head.write("E");
    head.writeInt32BE(fields.length + 4, 1);
    socket.end(Buffer.concat([head, fields]));
  }
}

/**
 * PGlite behind enough of the Postgres wire protocol for the server: no
 * password, and one batch of messages at a time (up to Sync, Flush or Query).
 * After holdNext() the next batch waits for release().
 */
class WirePostgres {
  readonly lite = new PGlite("memory://");
  private readonly server = createServer((socket) => this.serve(socket));
  private readonly sockets = new Set<Socket>();
  private queue: Promise<void> = Promise.resolve();
  private gate: Promise<void> | undefined;
  private onHeld = () => {};
  release = () => {};

  async listen(): Promise<number> {
    cleanups.push(() => this.lite.close());
    await runMigrations(this.lite);
    cleanups.push(async () => {
      this.release();
      for (const socket of this.sockets) socket.destroy();
      this.server.close();
      await this.queue;
    });
    this.server.listen(0, HOST);
    await once(this.server, "listening");
    return (this.server.address() as AddressInfo).port;
  }

  /** Resolves when a query is held. */
  holdNext(): Promise<void> {
    this.gate = new Promise((res) => {
      this.release = res;
    });
    return new Promise((res) => {
      this.onHeld = res;
    });
  }

  private serve(socket: Socket): void {
    this.sockets.add(socket);
    socket.on("error", () => {});
    socket.once("close", () => this.sockets.delete(socket));
    let started = false;
    let input = Buffer.alloc(0);
    let batch: Buffer[] = [];
    /** The next whole message, or null. Only the startup message has no type byte. */
    const next = (): Buffer | null => {
      const type = started ? 1 : 0;
      if (input.length < type + 4) return null;
      const length = type + input.readInt32BE(type);
      if (input.length < length) return null;
      const message = Buffer.from(input.subarray(0, length));
      input = input.subarray(length);
      return message;
    };
    const handle = (message: Buffer) => {
      const kind = String.fromCharCode(message[0] ?? 0);
      if (!started) {
        started = true;
        // AuthenticationOk, ReadyForQuery (idle)
        socket.write(Buffer.from([82, 0, 0, 0, 8, 0, 0, 0, 0, 90, 0, 0, 0, 5, 73]));
      } else if (kind === "X") {
        socket.end();
      } else {
        batch.push(message);
        if (!"SHQ".includes(kind)) return;
        this.run(socket, Buffer.concat(batch));
        batch = [];
      }
    };
    socket.on("data", (chunk: Buffer) => {
      input = Buffer.concat([input, chunk]);
      for (let message = next(); message; message = next()) handle(message);
    });
  }

  private run(socket: Socket, messages: Buffer): void {
    this.queue = this.queue.then(async () => {
      if (this.gate) {
        this.onHeld();
        await this.gate;
      }
      const answer = await this.lite.execProtocolRaw(messages);
      if (!socket.destroyed) socket.write(answer);
    });
  }
}

describe("the server process on a stop signal", { timeout: TEST_LIMIT_MS }, () => {
  it.each(["SIGTERM", "SIGINT"] as const)("%s: exits by itself with code 0", async (signal) => {
    const server = new ServerProcess(CLOSED_PORT);
    await server.ready();
    server.kill(signal);
    expect(await within("exit", STOP_LIMIT_MS, server.exited)).toEqual({ code: 0, signal: null });
  });

  it("an open keep-alive connection does not hold it up", async () => {
    const server = new ServerProcess(CLOSED_PORT);
    const port = await server.ready();
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    cleanups.push(() => agent.destroy());
    const socket = await health(port, agent);
    expect(socket.destroyed).toBe(false); // open and idle when the signal comes

    server.kill("SIGTERM");
    expect(await within("exit", STOP_LIMIT_MS, server.exited)).toEqual({ code: 0, signal: null });
  });

  // With keep-alive the client leaves the connection open after the answer, as
  // a proxy or a browser does; the server has to close it.
  it.each([
    ["a closing", false],
    ["a keep-alive", true],
  ])("a request in flight on %s connection gets its answer first", async (_name, keepAlive) => {
    const database = new FakePostgres(false);
    const server = new ServerProcess(await database.listen());
    const port = await server.ready();

    // A sign-in needs the database, which now holds the connection.
    database.hold = true;
    const agent = new Agent({ keepAlive });
    cleanups.push(() => agent.destroy());
    const req = request({
      host: HOST,
      port,
      method: "POST",
      path: "/api/auth/sign-in/email",
      agent,
      headers: { "content-type": "application/json", origin: `http://${HOST}` },
    });
    const answered = once(req, "response") as Promise<[IncomingMessage]>;
    answered.catch(() => {}); // reported by the await below
    req.end(JSON.stringify({ email: "someone@example.test", password: "synthetic-password" }));
    await server.outputMatch(/"url":"\/api\/auth\/sign-in/, START_LIMIT_MS);
    await server.whileRunning("database connection", START_LIMIT_MS, database.firstHeld);

    server.kill("SIGTERM");
    await server.outputMatch(/SIGTERM/, STOP_LIMIT_MS); // the stop has begun
    // "Does not exit" has no event to wait for, so this waits for a time. An
    // exit, or a database closed under the request, shows up here.
    const early = await Promise.race([server.exited, answered, delay(HOLD_MS, "waiting")]);
    expect(early).toBe("waiting");
    database.release();

    // The database error makes it a 5xx: the answer matters, not the sign-in.
    const [res] = await within("answer", STOP_LIMIT_MS, answered);
    expect(res.statusCode).toBeGreaterThanOrEqual(500);
    res.resume();
    expect(await within("exit", STOP_LIMIT_MS, server.exited)).toEqual({ code: 0, signal: null });
  });

  // app.close() does not wait for a handler whose client has gone, and a
  // query refused in the middle of it names its parameters in the error.
  it("a sign-in whose client has gone is finished and audited, and logs no address", async () => {
    const email = "synthetic-person@example.test";
    const database = new WirePostgres();
    const server = new ServerProcess(await database.listen());
    const port = await server.ready();

    const held = database.holdNext();
    const req = request({
      host: HOST,
      port,
      method: "POST",
      path: "/api/auth/sign-in/email",
      agent: false,
      headers: { "content-type": "application/json", origin: `http://${HOST}` },
    });
    req.on("error", () => {}); // "socket hang up": this side leaves
    const gone = new Promise((res) => req.once("close", res));
    req.end(JSON.stringify({ email, password: "synthetic-password" }));
    await server.outputMatch(/"url":"\/api\/auth\/sign-in/, START_LIMIT_MS);
    await server.whileRunning("a query of the sign-in", START_LIMIT_MS, held);
    req.destroy();
    await gone;

    server.kill("SIGTERM");
    await server.outputMatch(/SIGTERM/, STOP_LIMIT_MS);
    // Shorter than HOLD_MS: the sign-in sends its next query while the stop is
    // under way, which is when a closing database client would refuse it.
    const early = await Promise.race([server.exited, delay(1_000, "waiting")]);
    database.release();
    const exit = await within("exit", STOP_LIMIT_MS, server.closed);
    const events = await database.lite.query<{ event: string }>("SELECT event FROM auth_events");
    // One comparison, so that a failure shows everything that went wrong.
    expect({
      early,
      exit,
      addressInOutput: server.output.includes(email),
      failedQueryInOutput: server.output.includes("Failed query"),
      events: events.rows.map((row) => row.event),
    }).toEqual({
      early: "waiting",
      exit: { code: 0, signal: null },
      addressInOutput: false,
      failedQueryInOutput: false,
      events: ["login_failure"],
    });
  });

  it("connections with half a request are cut before the total limit", async () => {
    const server = new ServerProcess(CLOSED_PORT);
    const port = await server.ready();
    const halfHeader = "POST /api/auth/sign-in/email HTTP/1.1\r\nHost: 127.0.0.1\r\n";
    const halfBody = `${halfHeader}Origin: http://${HOST}\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{"email":`;
    for (const part of [halfHeader, halfBody]) {
      const socket = connect(port, HOST);
      cleanups.push(() => socket.destroy());
      socket.on("error", () => {});
      await once(socket, "connect");
      await new Promise((res) => socket.write(part, res));
    }
    // The second request has reached the server, so the first part has too.
    await server.outputMatch(/"url":"\/api\/auth\/sign-in/, START_LIMIT_MS);

    server.kill("SIGTERM");
    expect(await within("exit", TOTAL_LIMIT_MS, server.exited)).toEqual({ code: 0, signal: null });
  });

  it("a signal before it listens ends it at once", async () => {
    // The start work waits for a database that never answers.
    const database = new FakePostgres(true);
    const server = new ServerProcess(await database.listen());
    // Better Auth connects while the app is still being built, so a connection
    // alone does not show the start work; its first log line does.
    await server.outputMatch(/dev fallback session secret/, START_LIMIT_MS);
    await server.whileRunning("database connection", START_LIMIT_MS, database.firstHeld);
    expect(server.output).not.toContain("listening at");

    server.kill("SIGTERM");
    const exit = await within("exit", EARLY_STOP_LIMIT_MS, server.exited);
    expect(exit).toEqual({ code: expect.any(Number), signal: null });
  });
});
