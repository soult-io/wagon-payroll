/**
 * PAY-297: a mutating request passes only when its Origin (or Referer) is
 * BASE_URL, this request's own Host, or outside production the Vite dev
 * server. Nothing an earlier request sent may change that, and the check
 * covers every path the router serves, however the path is written.
 */

import type { FastifyReply, FastifyRequest } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { csrfOriginCheck } from "../src/plugins/csrf.js";
import { createTestApp, ORIGIN, type TestContext } from "./helpers.js";

const EVIL = "evil.example.com";
const EVIL_ORIGIN = `https://${EVIL}`;
/** A public POST: past the origin check it answers 400 invalid_token. */
const ROUTE = "/api/onboarding/verify-token";
const REFUSED = [403, "csrf_origin_check_failed"];
const PASSED = [400, "invalid_token"];

let t: TestContext;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t.close();
});

async function post(headers: Record<string, string>, url = ROUTE) {
  const res = await t.app.inject({ method: "POST", url, headers, payload: { token: "x" } });
  return [res.statusCode, res.json().error];
}

describe("nothing is remembered between requests", () => {
  it.each(["GET", "POST"] as const)(
    "a %s with a foreign Host does not make that site's Origin pass later",
    async (method) => {
      expect(await post({ origin: EVIL_ORIGIN })).toEqual(REFUSED);
      await t.app.inject({
        method,
        url: ROUTE,
        headers: { host: EVIL },
        ...(method === "POST" ? { payload: { token: "x" } } : {}),
      });
      expect(await post({ origin: EVIL_ORIGIN })).toEqual(REFUSED);
      expect(await post({ referer: `${EVIL_ORIGIN}/page` })).toEqual(REFUSED);
    },
  );
});

describe("every spelling of a path is checked", () => {
  it.each(["/%61pi/onboarding/verify-token", "/ap%69/onboarding/verify%2Dtoken"])(
    "%s",
    async (url) => {
      // The router decodes it: with the right Origin it reaches the route.
      expect(await post(ORIGIN, url)).toEqual(PASSED);
      expect(await post({ origin: EVIL_ORIGIN }, url)).toEqual(REFUSED);
      expect(await post({}, url)).toEqual(REFUSED);
    },
  );
});

describe("what still passes", () => {
  it("BASE_URL as Origin or Referer, whatever the Host", async () => {
    expect(await post({ ...ORIGIN, host: "app:8927" })).toEqual(PASSED);
    expect(await post({ referer: "http://localhost/setup", host: "app:8927" })).toEqual(PASSED);
  });

  it("the request's own Host (reached at an address other than BASE_URL)", async () => {
    const host = "192.0.2.10:8927";
    expect(await post({ host, origin: `http://${host}` })).toEqual(PASSED);
    // The same host on another port is another site.
    expect(await post({ host, origin: "http://192.0.2.10:9999" })).toEqual(REFUSED);
  });

  it("a read needs no Origin", async () => {
    const res = await t.app.inject({ method: "GET", url: "/api/runtime-config" });
    expect(res.statusCode).toBe(200);
  });
});

describe("the Vite dev server (it keeps its own Origin)", () => {
  async function viteRefused(nodeEnv: string): Promise<boolean> {
    let code = 0;
    const reply = {
      code: (c: number) => {
        code = c;
        return reply;
      },
      send: async () => undefined,
    };
    const check = csrfOriginCheck({ baseUrl: "https://payroll.example.com", nodeEnv });
    const headers = { host: "localhost:8927", origin: "http://localhost:5173" };
    const req = { method: "POST", url: ROUTE, headers };
    await check(req as unknown as FastifyRequest, reply as unknown as FastifyReply);
    return code === 403;
  }

  it("passes outside production only", async () => {
    expect(await viteRefused("development")).toBe(false);
    expect(await viteRefused("production")).toBe(true);
  });
});
