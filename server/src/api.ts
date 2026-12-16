// HTTP API the app's screens call. People never handle keys or fees: their phone signs with a
// passkey, and this server submits the action and pays.
import Fastify, { type FastifyInstance } from "fastify";
import { isAddress, isHex, type Address, type Hex } from "viem";
import type { ChainClient, WebAuthnAuth } from "./chain.js";

export interface ApiDeps {
  chain?: Pick<ChainClient, "createWallet" | "challengeFor" | "relay">;
  /** Contracts this server will pay to call. Anything else is refused. */
  allowedTargets: Address[];
  logger?: boolean;
}

const hex32 = (v: unknown): v is Hex => isHex(v) && v.length === 66;

export function buildApi(deps: ApiDeps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? false });
  const allowed = new Set(deps.allowedTargets.map((a) => a.toLowerCase()));

  app.get("/health", async () => ({ ok: true }));

  app.register(async (chainRoutes) => {
    chainRoutes.addHook("onRequest", async (_req, reply) => {
      if (!deps.chain) return reply.code(503).send({ error: "chain not configured" });
    });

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
