// SPDX-License-Identifier: EUPL-1.2
// The shared event channel. The backbone tells apps what they need to know, for example that a person
// deleted their account (so every app forgets them). Apps don't need to ask: each event is pushed to
// every app that listens for its type, and retried until the app confirms it.
//
// Every message is signed with the backbone's Ed25519 key. Apps check it with the public key at
// GET /events/public-key, so no secret has to be shared with each app.
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import type { Db } from "./db.js";

/** The event types the backbone sends. Apps can only rely on these. */
export const EVENT_TYPES = ["person.deleted"] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export interface Subscriber {
  /** The app's client id at the login. */
  app: string;
  /** Where the app receives events, e.g. https://daycare.example.be/society4/events */
  url: string;
  types: EventType[];
}

/** A delivery is retried with growing pauses (1 min, 2, 4, … up to 6 hours) for about 3 days. */
export const MAX_ATTEMPTS = 20;
const backoffMs = (attempt: number) => Math.min(60_000 * 2 ** (attempt - 1), 6 * 3600_000);

export function checkSubscribers(list: unknown, { production }: { production: boolean }): Subscriber[] {
  if (!Array.isArray(list)) throw new Error("event subscribers must be a list");
  return list.map((s, i) => {
    const where = `subscriber ${i + 1}`;
    if (!s || typeof s.app !== "string" || !/^[a-z0-9][a-z0-9-]{1,62}$/.test(s.app)) throw new Error(`${where}: bad app id`);
    const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(s.url ?? "");
    if (!/^https:\/\//.test(s.url ?? "") && !(local && !production)) throw new Error(`${where}: url must use https`);
    if (!Array.isArray(s.types) || !s.types.length || s.types.some((t: string) => !EVENT_TYPES.includes(t as EventType))) {
      throw new Error(`${where}: types must be some of ${EVENT_TYPES.join(", ")}`);
    }
    return { app: s.app, url: s.url, types: s.types };
  });
}

/** Records an event and who must receive it, in one step. */
export async function publish(db: Db, subscribers: Subscriber[], type: EventType, data: Record<string, unknown>) {
  return db.transaction((tx) => insertEvent(tx, subscribers, type, data));
}

/** Same as publish, inside a transaction that is already open. */
export async function insertEvent(tx: Db, subscribers: Subscriber[], type: EventType, data: Record<string, unknown>) {
  {
    const { rows } = await tx.query<{ id: string }>("INSERT INTO events (type, data) VALUES ($1, $2) RETURNING id", [
      type,
      JSON.stringify(data),
    ]);
    const id = rows[0].id;
    for (const s of subscribers.filter((x) => x.types.includes(type))) {
      await tx.query("INSERT INTO deliveries (event_id, app) VALUES ($1, $2)", [id, s.app]);
    }
    return Number(id);
  }
}

export interface Signer {
  keyId: string;
  sign(message: string): string;
  publicJwk(): Record<string, string>;
}

/** The backbone's signing key from a base64 PKCS#8 Ed25519 key. Without one, a temporary key is made. */
export function signer(pkcs8Base64?: string): Signer {
  const key: KeyObject = pkcs8Base64
    ? createPrivateKey({ key: Buffer.from(pkcs8Base64, "base64"), format: "der", type: "pkcs8" })
    : generateKeyPairSync("ed25519").privateKey;
  if (key.asymmetricKeyType !== "ed25519") throw new Error("the events signing key must be Ed25519");
  const jwk = createPublicKey(key).export({ format: "jwk" }) as Record<string, string>;
  const keyId = jwk.x.slice(0, 16);
  return {
    keyId,
    sign: (message) => sign(null, Buffer.from(message), key).toString("base64url"),
    publicJwk: () => ({ kty: "OKP", crv: "Ed25519", x: jwk.x, kid: keyId, use: "sig", alg: "EdDSA" }),
  };
}

/** Sends every due delivery once. Returns how many were confirmed. Safe to run often. */
export async function deliverDue(db: Db, subscribers: Subscriber[], key: Signer, fetchFn: typeof fetch = fetch, now = new Date()) {
  const byApp = new Map(subscribers.map((s) => [s.app, s]));
  const { rows } = await db.query<{ event_id: string; app: string; attempts: number; type: string; data: unknown; created_at: Date }>(
    `SELECT d.event_id, d.app, d.attempts, e.type, e.data, e.created_at
       FROM deliveries d JOIN events e ON e.id = d.event_id
      WHERE d.delivered_at IS NULL AND d.gave_up_at IS NULL AND d.next_at <= $1
      ORDER BY d.event_id LIMIT 100`,
    [now],
  );
  let delivered = 0;
  for (const row of rows) {
    const sub = byApp.get(row.app);
    const attempts = row.attempts + 1;
    let ok = false;
    if (sub) {
      const body = JSON.stringify({ id: String(row.event_id), type: row.type, time: new Date(row.created_at).toISOString(), data: row.data });
      const t = Math.floor(now.getTime() / 1000);
      try {
        const res = await fetchFn(sub.url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "society4-event-signature": `t=${t},kid=${key.keyId},ed25519=${key.sign(`${t}.${body}`)}`,
          },
          body,
          signal: AbortSignal.timeout(10_000),
        });
        ok = res.status >= 200 && res.status < 300;
      } catch {
        ok = false;
      }
    }
    if (ok) {
      delivered++;
      await db.query("UPDATE deliveries SET attempts = $3, delivered_at = $4 WHERE event_id = $1 AND app = $2", [row.event_id, row.app, attempts, now]);
    } else if (attempts >= MAX_ATTEMPTS || !sub) {
      await db.query("UPDATE deliveries SET attempts = $3, gave_up_at = $4 WHERE event_id = $1 AND app = $2", [row.event_id, row.app, attempts, now]);
    } else {
      await db.query("UPDATE deliveries SET attempts = $3, next_at = $4 WHERE event_id = $1 AND app = $2", [
        row.event_id,
        row.app,
        attempts,
        new Date(now.getTime() + backoffMs(attempts)),
      ]);
    }
  }
  return delivered;
}
