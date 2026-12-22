/**
 * CSRF protection (spec 3): SameSite=Lax cookies (set by BA) PLUS an explicit
 * Origin/Referer check on every mutating request. SPA + API are same-origin
 * behind NPM, so a matching Origin (or Referer fallback) is required.
 *
 * PAY-297: the check looks only at the request itself, never at what earlier
 * requests sent. It has no path condition: the router decodes a path before
 * matching ("/%61pi/x" reaches "/api/x"), so a test on req.url can be skipped.
 */

import type { FastifyReply, FastifyRequest } from "fastify";
import { DEV_VITE_ORIGIN } from "../auth/passkey-config.js";
import type { AppConfig } from "../config.js";

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function originOf(header: string | undefined): string | null {
  if (!header) return null;
  try {
    return new URL(header).host;
  } catch {
    return null;
  }
}

export function csrfOriginCheck(config: Pick<AppConfig, "baseUrl" | "nodeEnv">) {
  // The Vite dev server proxies /api but keeps its own Origin (as in auth.ts trustedOrigins).
  const trusted = [config.baseUrl, ...(config.nodeEnv === "production" ? [] : [DEV_VITE_ORIGIN])];
  const allowed: ReadonlySet<string | null> = new Set(trusted.map(originOf));
  return async function check(req: FastifyRequest, reply: FastifyReply): Promise<void> {
    if (!MUTATING.has(req.method)) return;
    const host =
      originOf(req.headers.origin) ?? originOf(req.headers.referer as string | undefined);
    // Own Host: an install reached at an address other than BASE_URL. A browser
    // sets both headers itself, so another site's page cannot make them match.
    if (!host || !(allowed.has(host) || host === req.headers.host)) {
      await reply.code(403).send({ error: "csrf_origin_check_failed" });
    }
  };
}
