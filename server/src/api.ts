// HTTP API the app's screens call. People never handle keys or fees: their phone signs with a
// passkey, and this server submits the action and pays.
import Fastify, { type FastifyInstance } from "fastify";
import { isAddress, isHex, toFunctionSelector, type Address, type Hex } from "viem";
import type { ChainClient, WebAuthnAuth } from "./chain.js";
import type { Db } from "./db.js";
import { parseEvent, recordEvent, verifySignature } from "./login-events.js";
import type { Signer, Subscriber } from "./events.js";
import { peopleRoutes, type PersonVerifier } from "./people-api.js";
import type { FastifyRequest } from "fastify";
import { requestRoutes, type RequestDeps } from "./requests-api.js";

export interface ApiDeps {
  chain?: Pick<ChainClient, "createWallet" | "challengeFor" | "relay">;
  /** Contracts this server will pay to call. Anything else is refused. */
  allowedTargets: Address[];
  logger?: boolean;
  /** Messages from the Society4 login. Only for the backbone's own server; leave out in app servers. */
  loginEvents?: { db: Db; secret: string; onRecorded?: () => void };
  /** The shared event channel (backbone only): who listens, and the key that signs messages. */
  events?: { subscribers: Subscriber[]; signer: Signer };
  /** Devices and notification choices for logged-in people (backbone only). */
  people?: { db: Db; verify: PersonVerifier };
  /** The shared request service (backbone only). */
  requests?: RequestDeps;
  /**
   * Who may make this server pay fees. With it, creating a wallet or relaying an action needs a
   * Society4 login, each person has an hourly limit, and the whole server a daily one.
   */
  chainLimits?: { verify: PersonVerifier; perPersonPerHour: number; perDay: number };
}

/**
 * Actions that protect someone: cancelling a recovery or key change, cancelling a wallet passkey
 * move, and objecting to an entry. These never count towards the hourly or daily limit, so an
 * attacker can't use up the limit to stop someone from cancelling. They have a separate, generous
 * hourly limit per person instead.
 */
export const PROTECTIVE = new Set(
  [
    "function cancelRecovery()",
    "function cancelPasskeyChange()",
    "function object(uint256 batch, (uint256 circle, uint256 helper, uint256 helped, bytes32 request, bytes32 details) entry, bytes32[] proof, bytes32 reason)",
  ].map((f) => toFunctionSelector(f)),
);
export const PROTECTIVE_PER_HOUR = 20;

export const isProtective = (data: unknown) => typeof data === "string" && PROTECTIVE.has(data.slice(0, 10).toLowerCase() as Hex);

/** Counts paid calls: per person per hour, and for the whole server per day. In memory. */
export class FeeLimiter {
  private hours = new Map<string, number[]>();
  private protective = new Map<string, number[]>();
  private day = { start: 0, count: 0 };
  constructor(
    private perPersonPerHour: number,
    private perDay: number,
  ) {}
  /** Undefined when allowed (and counted), otherwise why not. */
  take(person: string, now = Date.now()): string | undefined {
    if (now - this.day.start >= 86_400_000) this.day = { start: now, count: 0 };
    if (this.day.count >= this.perDay) return "this server reached its daily limit; try again tomorrow";
    const recent = (this.hours.get(person) ?? []).filter((t) => now - t < 3_600_000);
    if (recent.length >= this.perPersonPerHour) return "too many actions this hour; try again later";
    recent.push(now);
    this.hours.set(person, recent);
    this.day.count += 1;
    return undefined;
  }
  /** A protective action (see PROTECTIVE): outside the normal limits, with its own hourly one. */
  takeProtective(person: string, now = Date.now()): string | undefined {
    const recent = (this.protective.get(person) ?? []).filter((t) => now - t < 3_600_000);
    if (recent.length >= PROTECTIVE_PER_HOUR) return "too many cancels this hour; try again later";
    recent.push(now);
    this.protective.set(person, recent);
    return undefined;
  }
}

const hex32 = (v: unknown): v is Hex => isHex(v) && v.length === 66;

export function buildApi(deps: ApiDeps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? false });
  const allowed = new Set(deps.allowedTargets.map((a) => a.toLowerCase()));

  app.get("/health", async () => ({ ok: true }));

  if (deps.people) peopleRoutes(app, deps.people.db, deps.people.verify);
  if (deps.requests) requestRoutes(app, deps.requests);

  if (deps.events) {
    const { signer } = deps.events;
    /** Apps check event signatures with this key. */
    app.get("/events/public-key", async () => ({ keys: [signer.publicJwk()] }));
  }

  if (deps.loginEvents) {
    const { db, secret, onRecorded } = deps.loginEvents;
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
        if (await recordEvent(db, event, deps.events?.subscribers)) onRecorded?.();
        return reply.code(204).send();
      });
    });
  }

  const limiter = deps.chainLimits ? new FeeLimiter(deps.chainLimits.perPersonPerHour, deps.chainLimits.perDay) : undefined;
  app.register(async (chainRoutes) => {
    chainRoutes.addHook("onRequest", async (_req, reply) => {
      if (!deps.chain) return reply.code(503).send({ error: "chain not configured" });
    });
    if (deps.chainLimits) {
      const { verify } = deps.chainLimits;
      chainRoutes.addHook("preHandler", async (req: FastifyRequest, reply) => {
        const [scheme, token] = (req.headers.authorization ?? "").split(" ");
        let person: string;
        try {
          if (scheme !== "Bearer" || !token) throw new Error();
          person = await verify(token);
        } catch {
          return reply.code(401).send({ error: "log in with Society4" });
        }
        // Asking for a challenge costs nothing; creating a wallet or relaying does.
        if (req.url.startsWith("/actions/challenge")) return;
        const body = req.body as { data?: unknown } | undefined;
        const refused =
          req.url.startsWith("/actions") && isProtective(body?.data) ? limiter!.takeProtective(person) : limiter!.take(person);
        if (refused) {
          req.log.warn({ person }, refused);
          return reply.code(429).send({ error: refused });
        }
      });
    }

    /** Create (or find) the hidden wallet for a passkey's public key. */
    chainRoutes.post<{ Body: { qx: string; qy: string } }>("/wallets", async (req, reply) => {
      const { qx, qy } = req.body ?? ({} as never);
      if (!hex32(qx) || !hex32(qy)) return reply.code(400).send({ error: "qx and qy must be 32-byte hex" });
      return { wallet: await deps.chain!.createWallet(qx, qy) };
    });

    /** What the passkey must sign for an action. */
    chainRoutes.post<{ Body: { wallet: string; target: string; data: string; deadline: string } }>(
      "/actions/challenge",
      async (req, reply) => {
        const b = parseAction(req.body, allowed);
        if ("error" in b) return reply.code(400).send(b);
        return { challenge: await deps.chain!.challengeFor(b.wallet, b.target, b.data, b.deadline) };
      },
    );

    /** Submit a signed action and pay its fee. */
    chainRoutes.post<{
      Body: { wallet: string; target: string; data: string; deadline: string; auth: Record<string, string> };
    }>("/actions", async (req, reply) => {
      const b = parseAction(req.body, allowed);
      if ("error" in b) return reply.code(400).send(b);
      const a = req.body.auth ?? {};
      const auth: WebAuthnAuth = {
        r: a.r as Hex,
        s: a.s as Hex,
        challengeIndex: BigInt(a.challengeIndex ?? 0),
        typeIndex: BigInt(a.typeIndex ?? 0),
        authenticatorData: a.authenticatorData as Hex,
        clientDataJSON: a.clientDataJSON ?? "",
      };
      if (!hex32(auth.r) || !hex32(auth.s) || !isHex(auth.authenticatorData)) {
        return reply.code(400).send({ error: "bad passkey signature" });
      }
      try {
        return { tx: await deps.chain!.relay(b.wallet, b.target, b.data, b.deadline, auth) };
      } catch (err) {
        req.log.warn(err, "relay failed");
        return reply.code(422).send({ error: "the action was refused" });
      }
    });
  });

  return app;
}

function parseAction(
  body: { wallet?: string; target?: string; data?: string; deadline?: string } | undefined,
  allowed: Set<string>,
): { wallet: Address; target: Address; data: Hex; deadline: bigint } | { error: string } {
  const { wallet, target, data, deadline } = body ?? {};
  if (!wallet || !isAddress(wallet)) return { error: "bad wallet" };
  if (!target || !isAddress(target)) return { error: "bad target" };
  // The wallet itself is allowed too, so people can move to a new passkey.
  if (!allowed.has(target.toLowerCase()) && target.toLowerCase() !== wallet.toLowerCase()) {
    return { error: "this server doesn't pay for calls to that contract" };
  }
  if (!data || !isHex(data)) return { error: "bad data" };
  if (!deadline || !/^\d+$/.test(deadline)) return { error: "bad deadline" };
  return { wallet, target, data, deadline: BigInt(deadline) };
}
