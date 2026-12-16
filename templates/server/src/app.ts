// SPDX-License-Identifier: EUPL-1.2
// The app itself. Add your own routes below the examples.
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { negotiate, isLocale, t, type Locale, type MessageKey } from "@society4/i18n";
import { tokenVerifier, type Keys, type Person } from "./auth.ts";

declare module "fastify" {
  interface FastifyRequest {
    locale: Locale;
    person?: Person;
  }
}

export interface AppOptions {
  issuer: string;
  audience: string;
  keys: Keys;
  logger?: boolean;
}

export function buildApp(opts: AppOptions) {
  // Privacy: never log request bodies or tokens. Fastify's default logger only logs method, url and status.
  const app = Fastify({ logger: opts.logger ?? false });
  const verify = tokenVerifier(opts);

  app.decorateRequest("locale", "nl");
  app.decorateRequest("person", undefined);

  // Language: ?lang= wins, then the browser's Accept-Language, then Dutch.
  app.addHook("onRequest", async (req, reply) => {
    const q = (req.query as { lang?: string }).lang;
    req.locale = isLocale(q) ? q : negotiate(req.headers["accept-language"]);
    reply.header("content-language", req.locale);
    reply.header("x-content-type-options", "nosniff");
    reply.header("referrer-policy", "no-referrer");
  });

  const fail = (req: FastifyRequest, reply: FastifyReply, status: number, key: MessageKey) =>
    reply.code(status).send({ error: key.replace("error.", ""), message: t(req.locale, key) });

  /** Use as `preHandler: requireLogin` on any route that needs a logged-in person. */
  async function requireLogin(req: FastifyRequest, reply: FastifyReply) {
    const [scheme, token] = (req.headers.authorization ?? "").split(" ");
    if (scheme !== "Bearer" || !token) {
      reply.header("www-authenticate", "Bearer");
      return fail(req, reply, 401, "error.unauthorized");
    }
    try {
      req.person = await verify(token);
      if (req.person.locale && !(req.query as { lang?: string }).lang) req.locale = req.person.locale;
    } catch {
      reply.header("www-authenticate", 'Bearer error="invalid_token"');
      return fail(req, reply, 401, "error.unauthorized");
    }
  }

  app.setNotFoundHandler((req, reply) => fail(req, reply, 404, "error.notFound"));
  app.setErrorHandler((err, req, reply) => {
    req.log.error(err);
    return fail(req, reply, 500, "error.server");
  });

  // ---- Example routes -------------------------------------------------------------------------

  app.get("/health", async () => ({ ok: true }));

  app.get("/me", { preHandler: requireLogin }, async (req) => ({
    person: req.person,
    locale: req.locale,
    greeting: t(req.locale, "hello.greeting", { name: req.person!.name ?? req.person!.id }),
  }));

  return app;
}
