// SPDX-License-Identifier: EUPL-1.2
// The admin page (#69, #70): new apps to review, a pause button, and account resets.
// Phase 1 has one admin (the core team, Geoffrey on testnet), who logs in with the admin key.
import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { Db } from "./db.js";
import { replaceAppKey } from "./intake.js";
import type { LoginAdmin } from "./login-admin.js";
import { ADMIN_PAGE } from "./admin-page.js";

export interface AdminDeps {
  db: Db;
  /** S4_ADMIN_KEY: at least 32 characters. */
  key: string;
  login?: Pick<LoginAdmin, "resetAccount">;
}

const digest = (v: string) => createHash("sha256").update(v).digest();

export function adminRoutes(app: FastifyInstance, deps: AdminDeps) {
  if (deps.key.length < 32) throw new Error("S4_ADMIN_KEY must be at least 32 characters");
  const want = digest(deps.key);
  const { db } = deps;

  app.get("/admin", async (_req, reply) => reply.type("text/html; charset=utf-8").send(ADMIN_PAGE));

  app.register(async (scope) => {
    scope.addHook("preHandler", async (req, reply) => {
      const [scheme, key] = (req.headers.authorization ?? "").split(" ");
      if (scheme !== "Bearer" || !key || !timingSafeEqual(digest(key), want)) {
        return reply.code(401).send({ error: "admin key needed" });
      }
    });

    /** All apps, newest first, with how many objects each sent. */
    scope.get("/admin/api/apps", async () => {
      const { rows } = await db.query(
        `SELECT a.id::text, a.name, a.team, a.code_url AS "codeUrl", a.login_client AS "loginClient",
                a.paused, a.reviewed_at AS "reviewedAt", a.created_at AS "registeredAt",
                (SELECT count(*)::int FROM circles c WHERE c.app_id = a.id) AS circles,
                (SELECT count(*)::int FROM contributions k WHERE k.app_id = a.id) AS contributions,
                (SELECT count(*)::int FROM app_people p WHERE p.app_id = a.id) AS people
           FROM apps a ORDER BY a.id DESC`,
      );
      return { apps: rows };
    });

    scope.post<{ Params: { id: string } }>("/admin/api/apps/:id/reviewed", async (req, reply) => {
      const { rows } = await db.query("UPDATE apps SET reviewed_at = now() WHERE id = $1 AND reviewed_at IS NULL RETURNING id", [num(req.params.id)]);
      return rows.length ? reply.code(204).send() : reply.code(404).send({ error: "no such app, or already reviewed" });
    });

    /** Pause or resume. Paused: the app can't send, and its objects don't count until it's resumed. */
    scope.post<{ Params: { id: string }; Body: { paused?: unknown } }>("/admin/api/apps/:id/pause", async (req, reply) => {
      if (typeof req.body?.paused !== "boolean") return reply.code(400).send({ error: "paused must be true or false" });
      const { rows } = await db.query("UPDATE apps SET paused = $2 WHERE id = $1 RETURNING id", [num(req.params.id), req.body.paused]);
      return rows.length ? reply.code(204).send() : reply.code(404).send({ error: "no such app" });
    });

    /** A new key for an app team that lost theirs, or whose key leaked. The old key stops at once. */
    scope.post<{ Params: { id: string } }>("/admin/api/apps/:id/new-key", async (req, reply) => {
      const key = await replaceAppKey(db, num(req.params.id));
      return key ? { key } : reply.code(404).send({ error: "no such app" });
    });

    /** Account reset: by Society4 number. The person gets an email to make a new passkey. */
    scope.post<{ Params: { number: string } }>("/admin/api/people/:number/reset", async (req, reply) => {
      if (!deps.login) return reply.code(503).send({ error: "the login is not connected" });
      const { rows } = await db.query<{ login_id: string }>("SELECT login_id FROM people WHERE number = $1", [num(req.params.number)]);
      if (!rows.length || !(await deps.login.resetAccount(rows[0].login_id))) return reply.code(404).send({ error: "nobody has that number" });
      req.log.info({ number: req.params.number }, "account reset by the admin");
      return reply.code(204).send();
    });
  });
}

/** A path number, or 0 (which matches nothing) for anything else. */
const num = (v: string) => (/^[1-9]\d{0,18}$/.test(v) ? v : "0");
