// SPDX-License-Identifier: EUPL-1.2
// Events from the Society4 backbone, for example "this person deleted their account".
// The backbone pushes them to POST /society4/events and signs each one with its Ed25519 key.
// This file checks the signature, skips repeats, and calls your handler.
//
// Backbone rule: when a person is deleted, forget them (delete or anonymise what you hold) within 30 days.
import { createPublicKey, verify, type KeyObject } from "node:crypto";
import type { FastifyInstance } from "fastify";

export interface BackboneEvent {
  id: string;
  type: "person.deleted" | (string & {});
  time: string;
  data: Record<string, unknown>;
}

export interface EventHandlers {
  /** Remove or anonymise everything this app holds about the person. */
  personDeleted(personId: string): Promise<void>;
  /** Return true if this event id was handled before (store ids in your database). */
  seen?(id: string): Promise<boolean>;
  markSeen?(id: string): Promise<void>;
}

const MAX_AGE_SECONDS = 300;

/** Finds the backbone's public keys (GET <backbone>/events/public-key). */
export async function backboneKeys(backboneUrl: string, fetchFn: typeof fetch = fetch): Promise<Map<string, KeyObject>> {
  const res = await fetchFn(`${backboneUrl.replace(/\/$/, "")}/events/public-key`);
  if (!res.ok) throw new Error(`Society4 backbone not reachable at ${backboneUrl} (${res.status})`);
  const { keys } = (await res.json()) as { keys: { kid: string; x: string }[] };
  return new Map(keys.map((k) => [k.kid, createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: k.x }, format: "jwk" })]));
}

export function checkSignature(keys: Map<string, KeyObject>, header: string | undefined, body: string, now = Date.now()) {
  const m = /^t=(\d+),kid=([\w-]+),ed25519=([\w-]+)$/.exec(header ?? "");
  if (!m) return false;
  if (Math.abs(now / 1000 - Number(m[1])) > MAX_AGE_SECONDS) return false;
  const key = keys.get(m[2]);
  return !!key && verify(null, Buffer.from(`${m[1]}.${body}`), key, Buffer.from(m[3], "base64url"));
}

/** Adds POST /society4/events to the app. */
export function receiveEvents(app: FastifyInstance, keys: Map<string, KeyObject>, handlers: EventHandlers) {
  app.register(async (scope) => {
    scope.addContentTypeParser("application/json", { parseAs: "string", bodyLimit: 64 * 1024 }, (_req, body, done) => done(null, body));
    scope.post("/society4/events", async (req, reply) => {
      const body = req.body as string;
      if (!checkSignature(keys, req.headers["society4-event-signature"] as string | undefined, body)) {
        return reply.code(401).send({ error: "bad signature" });
      }
      const event = JSON.parse(body) as BackboneEvent;
      if (await handlers.seen?.(event.id)) return reply.code(204).send();
      if (event.type === "person.deleted" && typeof event.data.personId === "string") {
        await handlers.personDeleted(event.data.personId);
      }
      // Unknown types are confirmed and ignored, so new backbone events never break older apps.
      await handlers.markSeen?.(event.id);
      return reply.code(204).send();
    });
  });
}
