/**
 * PAY-312 — trackHandlers (src/running-handlers.ts): finished() waits for route
 * handlers and preHandlers that app.close() does not wait for, because their
 * client has gone. A small Fastify app, no database.
 */

import { once } from "node:events";
import { get } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { trackHandlers } from "../src/running-handlers.js";

/** Several times the two quiet checks (50 ms apart) of finished(). */
const STILL_WAITING_MS = 300;
const QUICK_MS = 2_000;

let app: FastifyInstance;
let handlers: ReturnType<typeof trackHandlers>;

/** Work that has begun and ends when the test says so. */
function heldWork() {
  let begin!: () => void;
  let release!: () => void;
  const begun = new Promise<void>((resolve) => {
    begin = resolve;
  });
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const work = async () => {
    begin();
    await released;
  };
  return { work, begun, release };
}

const waiting = (finished: Promise<void>) =>
  Promise.race([finished.then(() => "finished"), delay(STILL_WAITING_MS, "waiting")]);

const soon = (finished: Promise<void>) =>
  Promise.race([finished.then(() => "finished"), delay(QUICK_MS, "waiting")]);

/** finished() waits while the work is held and resolves after it. */
async function expectWaitsFor(held: ReturnType<typeof heldWork>) {
  await held.begun;
  const finished = handlers.finished();
  expect(await waiting(finished)).toBe("waiting");
  held.release();
  expect(await soon(finished)).toBe("finished");
}

beforeEach(() => {
  app = Fastify();
  handlers = trackHandlers(app);
});

afterEach(async () => {
  await app.close();
});

describe("trackHandlers", () => {
  it("resolves quickly when nothing is at work, also after a request", async () => {
    expect(await soon(handlers.finished())).toBe("finished");
    app.get("/", async () => ({ ok: true }));
    expect((await app.inject("/")).json()).toEqual({ ok: true });
    expect(await soon(handlers.finished())).toBe("finished");
  });

  it("waits for a handler whose client has gone, which app.close() does not", async () => {
    const held = heldWork();
    app.get("/", async () => {
      await held.work();
      return "late";
    });
    await app.listen({ port: 0, host: "127.0.0.1" });
    const { port } = app.server.address() as AddressInfo;
    const req = get({ host: "127.0.0.1", port, agent: false });
    const gone = once(req, "error");
    await held.begun;
    req.destroy(new Error("client left"));
    await gone;

    await app.close(); // must not need the handler
    await expectWaitsFor(held);
  });

  it("waits for every handler at work, not only the first to end", async () => {
    const first = heldWork();
    const second = heldWork();
    app.get("/first", async () => first.work());
    app.get("/second", async () => second.work());
    const answers = Promise.all([app.inject("/first"), app.inject("/second")]);
    await Promise.all([first.begun, second.begun]);
    first.release();
    await expectWaitsFor(second);
    await answers;
  });

  it.each([
    [
      "rejects",
      async () => {
        throw new Error("synthetic");
      },
    ],
    [
      "throws at once",
      () => {
        throw new Error("synthetic");
      },
    ],
  ])("a handler that %s gives a 500 and is not counted any more", async (_name, handler) => {
    app.get("/", handler);
    expect((await app.inject("/")).statusCode).toBe(500);
    expect(await soon(handlers.finished())).toBe("finished");
  });

  it("waits for a handler that fails late", async () => {
    const held = heldWork();
    app.get("/", async () => {
      await held.work();
      throw new Error("synthetic");
    });
    const answer = app.inject("/");
    await expectWaitsFor(held);
    expect((await answer).statusCode).toBe(500);
  });

  it("waits for a preHandler at work", async () => {
    const held = heldWork();
    const handler = vi.fn(async () => "ok");
    app.get("/", { preHandler: async () => held.work() }, handler);
    const answer = app.inject("/");
    await held.begun;
    expect(handler).not.toHaveBeenCalled();
    await expectWaitsFor(held);
    expect((await answer).body).toBe("ok");
  });

  it("waits for each preHandler of an array and keeps their order", async () => {
    const first = heldWork();
    const second = heldWork();
    const order: string[] = [];
    const step = (name: string, held: ReturnType<typeof heldWork>) => async () => {
      order.push(name);
      await held.work();
    };
    app.get("/", { preHandler: [step("first", first), step("second", second)] }, async () => {
      order.push("handler");
      return "ok";
    });
    const answer = app.inject("/");
    await first.begun;
    expect(await waiting(handlers.finished())).toBe("waiting");
    first.release();
    await expectWaitsFor(second);
    expect((await answer).body).toBe("ok");
    expect(order).toEqual(["first", "second", "handler"]);
  });

  // A callback-style preHandler is not counted, so it opens a gap of 70 ms: the
  // first check (50 ms) sees nothing at work, the second (100 ms) the handler.
  it("one quiet check between a preHandler and its handler is not enough", async () => {
    const held = heldWork();
    let gapOpen!: () => void;
    const gap = new Promise<void>((resolve) => {
      gapOpen = resolve;
    });
    app.get(
      "/",
      {
        preHandler: [
          async () => {},
          (_req: unknown, _reply: unknown, done: () => void) => {
            setTimeout(done, 70);
            gapOpen();
          },
        ],
      },
      async () => held.work(),
    );
    const answer = app.inject("/");
    await gap;
    const finished = handlers.finished();
    expect(await waiting(finished)).toBe("waiting");
    held.release();
    expect(await soon(finished)).toBe("finished");
    await answer;
  });

  it("counts routes added by app.register", async () => {
    const held = heldWork();
    await app.register(async (child) => {
      child.get("/inner", async () => held.work());
    });
    const answer = app.inject("/inner");
    await expectWaitsFor(held);
    expect((await answer).statusCode).toBe(200);
  });

  it("a guard that answers 401 still stops the handler", async () => {
    const handler = vi.fn(async () => "secret");
    const guard = vi.fn(
      async (_req: unknown, reply: { code(n: number): { send(b: unknown): unknown } }) =>
        reply.code(401).send({ error: "unauthorized" }),
    );
    app.get("/one", { preHandler: guard }, handler);
    app.get("/list", { preHandler: [guard, async () => {}] }, handler);
    for (const url of ["/one", "/list"]) {
      const res = await app.inject(url);
      expect([res.statusCode, res.json()]).toEqual([401, { error: "unauthorized" }]);
    }
    expect(guard).toHaveBeenCalledTimes(2);
    expect(handler).not.toHaveBeenCalled();
    expect(await soon(handlers.finished())).toBe("finished");
  });
});
