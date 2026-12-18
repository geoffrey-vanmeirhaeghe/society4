// SPDX-License-Identifier: EUPL-1.2
// What a logged-in person can do with the backbone directly: register a phone or browser for push,
// and choose their notifications. Any Society4 app can call these with the person's login token.
import type { FastifyInstance, FastifyRequest } from "fastify";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import type { Db } from "./db.js";
import { getPrefs, setPrefs, SECURITY_TOPICS } from "./notifications.js";

export type PersonVerifier = (token: string) => Promise<string>;

/**
 * Checks a Society4 login token (signature, issuer, expiry) and returns the person id.
 * `clients` lists the approved apps whose tokens the backbone accepts: a token made for any other app
 * is refused, so an app can't take a person's token and act in their name here. An empty list
 * accepts no app at all.
 */
export function personVerifier(issuer: string, keys?: JWTVerifyGetKey, clients: string[] = []): PersonVerifier {
  const jwks = keys ?? createRemoteJWKSet(new URL(`${issuer}/protocol/openid-connect/certs`));
  return async (token) => {
    const { payload } = await jwtVerify(token, jwks, {
      issuer,
      audience: clients.length ? clients : ["(no app accepted)"],
      algorithms: ["ES256", "RS256", "EdDSA"],
      requiredClaims: ["sub", "exp"],
    });
    return payload.sub!;
  };
}

/**
 * Checks a login token that a person's app received (signature, issuer, expiry), and that it was
 * made for that app's login client. Returns the person's login id. An app can't use a token made for
 * another app, so it can only name people who logged in to it.
 */
export function clientTokenVerifier(issuer: string, keys?: JWTVerifyGetKey) {
  const jwks = keys ?? createRemoteJWKSet(new URL(`${issuer}/protocol/openid-connect/certs`));
  return async (token: string, client: string) => {
    const { payload } = await jwtVerify(token, jwks, { issuer, algorithms: ["ES256", "RS256", "EdDSA"], requiredClaims: ["sub", "exp"] });
    const aud = Array.isArray(payload.aud) ? payload.aud : payload.aud ? [payload.aud] : [];
    if (payload.azp !== client && !aud.includes(client)) throw new Error("token made for another app");
    return payload.sub!;
  };
}

/** Routes that need a logged-in person. `who(req)` gives their login id. */
export function withLogin(
  app: FastifyInstance,
  verify: PersonVerifier,
  routes: (scope: FastifyInstance, who: (req: FastifyRequest) => string) => void,
) {
  app.register(async (scope) => {
    scope.decorateRequest("personId", "");
    scope.addHook("preHandler", async (req, reply) => {
      const [scheme, token] = (req.headers.authorization ?? "").split(" ");
      try {
        if (scheme !== "Bearer" || !token) throw new Error();
        (req as FastifyRequest & { personId: string }).personId = await verify(token);
      } catch {
        return reply.code(401).send({ error: "log in with Society4" });
      }
    });
    routes(scope, (req) => (req as FastifyRequest & { personId: string }).personId);
  });
}

export function peopleRoutes(app: FastifyInstance, db: Db, verify: PersonVerifier) {
  withLogin(app, verify, (scope, who) => {

    /** Register this phone or browser for push. */
    scope.post<{ Body: { kind?: string; address?: string; keys?: { p256dh?: string; auth?: string } } }>("/me/devices", async (req, reply) => {
      const { kind, address, keys } = req.body ?? {};
      const web = kind === "web" && typeof address === "string" && /^https:\/\//.test(address) && !!keys?.p256dh && !!keys?.auth;
      const expo = kind === "expo" && typeof address === "string" && /^Expo(nent)?PushToken\[[\w-]+\]$/.test(address);
      if (!web && !expo) return reply.code(400).send({ error: "bad device" });
      await db.query(
        `INSERT INTO devices (person_id, kind, address, keys) VALUES ($1, $2, $3, $4)
         ON CONFLICT (address) DO UPDATE SET person_id = EXCLUDED.person_id, keys = EXCLUDED.keys`,
        [who(req), kind, address, web ? JSON.stringify({ p256dh: keys!.p256dh, auth: keys!.auth }) : null],
      );
      return reply.code(204).send();
    });

    /** Stop pushes to this phone or browser. */
    scope.delete<{ Body: { address?: string } }>("/me/devices", async (req, reply) => {
      await db.query("DELETE FROM devices WHERE person_id = $1 AND address = $2", [who(req), req.body?.address ?? ""]);
      return reply.code(204).send();
    });

    scope.get("/me/notifications", async (req) => ({ ...(await getPrefs(db, who(req))), alwaysOn: SECURITY_TOPICS }));

    scope.put<{ Body: { push?: unknown; email?: unknown } }>("/me/notifications", async (req, reply) => {
      const b = req.body ?? {};
      const next: { push?: boolean; email?: boolean } = {};
      for (const k of ["push", "email"] as const) {
        if (b[k] === undefined) continue;
        if (typeof b[k] !== "boolean") return reply.code(400).send({ error: `${k} must be true or false` });
        next[k] = b[k] as boolean;
      }
      return { ...(await setPrefs(db, who(req), next)), alwaysOn: SECURITY_TOPICS };
    });
  });
}
