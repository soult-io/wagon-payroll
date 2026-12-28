import { setTimeout as delay } from "node:timers/promises";
import type { FastifyInstance, RouteOptions } from "fastify";

type AnyFn = (this: unknown, ...args: unknown[]) => unknown;

/**
 * PAY-312: counts the route handlers and preHandlers at work. app.close() waits
 * for connections only: when the client has gone, its handler still runs, and
 * may still have to write an audit event. Call it before the routes are added.
 * Only async functions count; other hooks (onRequest, onSend) must not query.
 */
export function trackHandlers(app: FastifyInstance): { finished: () => Promise<void> } {
  let running = 0;
  const tracked = (fn: AnyFn): AnyFn =>
    function (...args) {
      const result = fn.apply(this, args);
      if (result instanceof Promise) {
        running += 1;
        const done = () => {
          running -= 1;
        };
        result.then(done, done);
      }
      return result;
    };
  app.addHook("onRoute", (route) => {
    const r = route as RouteOptions & { preHandler?: unknown };
    r.handler = tracked(r.handler as AnyFn) as RouteOptions["handler"];
    if (r.preHandler) {
      r.preHandler = [r.preHandler].flat().map((fn) => tracked(fn as AnyFn)) as never;
    }
  });
  return {
    finished: async () => {
      // Twice, because none counts for an instant between a preHandler and its handler.
      for (let quiet = 0; quiet < 2; quiet = running === 0 ? quiet + 1 : 0) await delay(50);
    },
  };
}
