// SPDX-License-Identifier: EUPL-1.2
// HTTP routes of the shared request service. Every Society4 app calls these with the person's login token.
import type { FastifyInstance, FastifyReply } from "fastify";
import { isHex, type Hex } from "viem";
import type { Db } from "./db.js";
import { withLogin, type PersonVerifier } from "./people-api.js";
import {
  agreeSchedule,
  cancelRequest,
  createRequest,
  createSchedule,
  doneChallenge,
  joinRequest,
  listRequests,
  markDone,
  offerHelp,
  removeHelper,
  RequestError,
  skipTurn,
  stopSchedule,
  type Directory,
} from "./requests.js";
import type { Assertion } from "./webauthn.js";

export interface RequestDeps {
  db: Db;
  key: Buffer;
  directory: Directory;
  verify: PersonVerifier;
  /** Web origins of Society4 apps whose passkey signatures are accepted. */
  origins: string[];
  /** The domain the Society4 passkeys belong to (e.g. society4.be). */
  rpId?: string;
}

const circleId = (v: unknown) => (typeof v === "string" && /^\d{1,78}$/.test(v) ? BigInt(v) : undefined);
const isDetails = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v) && JSON.stringify(v).length <= 4096;

async function run<T>(reply: FastifyReply, fn: () => Promise<T>) {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof RequestError) return reply.code(err.status).send({ error: err.message });
    throw err;
  }
}

export function requestRoutes(app: FastifyInstance, deps: RequestDeps) {
  const { db, key, directory: dir, origins } = deps;
  withLogin(app, deps.verify, (s, who) => {
    s.post<{ Body: { circle?: string; details?: unknown; helpersNeeded?: number } }>("/requests", async (req, reply) => {
      const b = req.body ?? {};
      const circle = circleId(b.circle);
      if (circle === undefined || !isDetails(b.details)) return reply.code(400).send({ error: "circle and details are needed" });
      return run(reply, async () => reply.code(201).send({ id: await createRequest(db, key, dir, who(req), { circle, details: b.details as never, helpersNeeded: b.helpersNeeded }) }));
    });

    s.get<{ Querystring: { circle?: string } }>("/requests", async (req, reply) => {
      const circle = circleId(req.query.circle);
      if (circle === undefined) return reply.code(400).send({ error: "which circle?" });
      return run(reply, async () => ({ requests: await listRequests(db, key, dir, who(req), circle) }));
    });

    s.post<{ Params: { id: string } }>("/requests/:id/join", async (req, reply) =>
      run(reply, async () => reply.code(204).send(await joinRequest(db, dir, who(req), req.params.id))),
    );
    s.post<{ Params: { id: string } }>("/requests/:id/offer", async (req, reply) =>
      run(reply, async () => reply.code(204).send(await offerHelp(db, dir, who(req), req.params.id))),
    );
    s.delete<{ Params: { id: string; helper: string } }>("/requests/:id/helpers/:helper", async (req, reply) =>
      run(reply, async () => reply.code(204).send(await removeHelper(db, who(req), req.params.id, req.params.helper))),
    );
    s.post<{ Params: { id: string } }>("/requests/:id/cancel", async (req, reply) =>
      run(reply, async () => reply.code(204).send(await cancelRequest(db, who(req), req.params.id))),
    );

    s.post<{ Params: { id: string } }>("/requests/:id/done/challenge", async (req, reply) =>
      run(reply, async () => ({ challenge: await doneChallenge(db, who(req), req.params.id) })),
    );
    s.post<{ Params: { id: string }; Body: { challenge?: string; assertion?: Assertion; note?: string } }>(
      "/requests/:id/done",
      async (req, reply) => {
        const { challenge, assertion, note } = req.body ?? {};
        const ok =
          isHex(challenge) &&
          challenge.length === 66 &&
          !!assertion &&
          ["credentialId", "authenticatorData", "clientDataJSON", "signature"].every((k) => typeof (assertion as never)[k] === "string");
        if (!ok) return reply.code(400).send({ error: "a challenge and a passkey signature are needed" });
        return run(reply, async () => ({
          entries: await markDone(db, key, who(req), req.params.id, { challenge: challenge as Hex, assertion: assertion!, note }, origins, undefined, deps.rpId),
        }));
      },
    );

    s.post<{ Params: { id: string } }>("/requests/:id/skip", async (req, reply) =>
      run(reply, async () => reply.code(204).send(await skipTurn(db, who(req), req.params.id))),
    );

    s.post<{ Body: { circle?: string; details?: unknown; members?: string[]; everyDays?: number; firstAt?: string; autoConfirmAfterHours?: number } }>(
      "/schedules",
      async (req, reply) => {
        const b = req.body ?? {};
        const circle = circleId(b.circle);
        if (circle === undefined || !isDetails(b.details) || !Array.isArray(b.members) || typeof b.firstAt !== "string") {
          return reply.code(400).send({ error: "circle, details, members, everyDays and firstAt are needed" });
        }
        return run(reply, async () =>
          reply.code(201).send({
            id: await createSchedule(db, key, dir, who(req), {
              circle,
              details: b.details as never,
              members: b.members!.map(String),
              everyDays: Number(b.everyDays),
              firstAt: new Date(b.firstAt!),
              autoConfirmAfterHours: b.autoConfirmAfterHours,
            }),
          }),
        );
      },
    );
    s.post<{ Params: { id: string } }>("/schedules/:id/agree", async (req, reply) =>
      run(reply, async () => reply.code(204).send(await agreeSchedule(db, who(req), req.params.id))),
    );
    s.post<{ Params: { id: string } }>("/schedules/:id/stop", async (req, reply) =>
      run(reply, async () => reply.code(204).send(await stopSchedule(db, who(req), req.params.id))),
    );
  });
}
