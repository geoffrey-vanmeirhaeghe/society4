// SPDX-License-Identifier: EUPL-1.2
// The routes apps use (phase 1, #72). An app registers itself, then calls everything else from its
// server with its app key: `Authorization: Bearer s4app_...`.
import type { FastifyInstance, FastifyReply } from "fastify";
import type { Db } from "./db.js";
import {
  addContribution,
  appForKey,
  contributionStatus,
  linkPerson,
  parseCircle,
  parseContribution,
  parseNewApp,
  Refused,
  registerApp,
  saveCircle,
} from "./intake.js";

/** Checks a person's login token and returns their login id, if the token was made for `client`. */
export type ClientTokenVerifier = (token: string, client: string) => Promise<string>;

export interface AppApiDeps {
  db: Db;
  verifyFor: ClientTokenVerifier;
}

const fail = (reply: FastifyReply, err: unknown) => {
  if (err instanceof Refused) return reply.code(err.status).send({ error: err.message });
  throw err;
};

export function appRoutes(app: FastifyInstance, { db, verifyFor }: AppApiDeps) {
  /** Open registration (#69). Keep the key that comes back: it is shown only once. */
  app.post("/apps", async (req, reply) => {
    try {
      const registered = await registerApp(db, parseNewApp(req.body));
      req.log.info({ app: registered.id }, "app registered");
      return reply.code(201).send({ app: registered.id, key: registered.key });
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.register(async (scope) => {
    scope.decorateRequest("appId", "");
    scope.decorateRequest("loginClient", "");
    scope.addHook("preHandler", async (req, reply) => {
      const [scheme, key] = (req.headers.authorization ?? "").split(" ");
      const found = scheme === "Bearer" ? await appForKey(db, key) : undefined;
      if (!found) return reply.code(401).send({ error: "app key needed" });
      if (found.paused) return reply.code(403).send({ error: "this app is paused by the Society4 admin" });
      Object.assign(req, { appId: found.id, loginClient: found.loginClient });
    });
    const appOf = (req: object) => (req as { appId: string }).appId;

    /**
     * A person logged in to the app: send their login token (made for the app's login client).
     * Returns their Society4 number. From then on the app may name them in circles and help.
     */
    scope.post<{ Body: { token?: unknown } }>("/app/people", async (req, reply) => {
      const token = req.body?.token;
      if (typeof token !== "string") return reply.code(400).send({ error: "token is needed" });
      let loginId: string;
      try {
        loginId = await verifyFor(token, (req as unknown as { loginClient: string }).loginClient);
      } catch {
        return reply.code(403).send({ error: "not a valid login token for this app" });
      }
      return { number: await linkPerson(db, appOf(req), loginId) };
    });

    scope.post("/app/circles", async (req, reply) => {
      try {
        return reply.code(201).send({ circle: await saveCircle(db, appOf(req), null, parseCircle(req.body)) });
      } catch (err) {
        return fail(reply, err);
      }
    });

    /** Replaces the circle's members, guests and agreement (send the whole list each time). */
    scope.put<{ Params: { id: string } }>("/app/circles/:id", async (req, reply) => {
      if (!/^[1-9]\d{0,18}$/.test(req.params.id)) return reply.code(404).send({ error: "no such circle" });
      try {
        return { circle: await saveCircle(db, appOf(req), req.params.id, parseCircle(req.body)) };
      } catch (err) {
        return fail(reply, err);
      }
    });

    /** A contribution object. The answer is the receipt: keep it. */
    scope.post("/app/contributions", async (req, reply) => {
      try {
        return reply.code(201).send(await addContribution(db, appOf(req), parseContribution(req.body)));
      } catch (err) {
        return fail(reply, err);
      }
    });

    scope.get<{ Params: { id: string } }>("/app/contributions/:id", async (req, reply) => {
      const status = /^[1-9]\d{0,18}$/.test(req.params.id) ? await contributionStatus(db, appOf(req), req.params.id) : undefined;
      return status ?? reply.code(404).send({ error: "no such contribution from this app" });
    });
  });
}
