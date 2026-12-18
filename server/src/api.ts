// SPDX-License-Identifier: EUPL-1.2
// The backbone's HTTP API: what apps send (app-api.ts), the admin page (admin.ts), people's devices and
// notification choices (people-api.ts), the shared event channel, and messages from the login.
import Fastify, { type FastifyInstance } from "fastify";
import { adminRoutes, type AdminDeps } from "./admin.js";
import { appRoutes, type AppApiDeps } from "./app-api.js";
import type { Db } from "./db.js";
import { parseEvent, recordEvent, verifySignature } from "./login-events.js";
import type { Signer, Subscriber } from "./events.js";
import { peopleRoutes, type PersonVerifier } from "./people-api.js";

export interface ApiDeps {
  logger?: boolean;
  /** Messages from the Society4 login. */
  loginEvents?: { db: Db; secret: string };
  /** The shared event channel: who listens, and the key that signs messages. */
  events?: { subscribers: Subscriber[]; signer: Signer };
  /** Devices and notification choices for logged-in people. */
  people?: { db: Db; verify: PersonVerifier };
  /** Registration, circle updates and contribution objects from apps. */
  apps?: AppApiDeps;
  /** The admin page. */
  admin?: AdminDeps;
}

export function buildApi(deps: ApiDeps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? false });

  app.get("/health", async () => ({ ok: true }));

  if (deps.people) peopleRoutes(app, deps.people.db, deps.people.verify);
  if (deps.apps) appRoutes(app, deps.apps);
  if (deps.admin) adminRoutes(app, deps.admin);

  if (deps.events) {
    const { signer } = deps.events;
    /** Apps check event signatures with this key. */
    app.get("/events/public-key", async () => ({ keys: [signer.publicJwk()] }));
  }

  if (deps.loginEvents) {
    const { db, secret } = deps.loginEvents;
    // The signature covers the exact bytes, so read the body as text.
    app.register(async (events) => {
      events.addContentTypeParser("application/json", { parseAs: "string", bodyLimit: 16 * 1024 }, (_req, body, done) =>
        done(null, body),
      );
      events.post("/login-events", async (req, reply) => {
        const body = req.body as string;
        if (!verifySignature(secret, req.headers["society4-signature"] as string | undefined, body)) {
          return reply.code(401).send({ error: "bad signature" });
        }
        let json: unknown;
        try {
          json = JSON.parse(body);
        } catch {
          return reply.code(400).send({ error: "not JSON" });
        }
        const event = parseEvent(json);
        if (!event) return reply.code(400).send({ error: "unknown event" });
        await recordEvent(db, event, deps.events?.subscribers);
        return reply.code(204).send();
      });
    });
  }

  return app;
}
