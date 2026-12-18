// SPDX-License-Identifier: EUPL-1.2
// Messages from the Society4 login (login/extension): a new person, a new passkey, a deleted account.
//
// A new person gets their Society4 number. A deleted account loses the link between the person and
// their number here, and every app is told to forget them. Passkeys are only the login's business in
// phase 1 (there are no wallets), so `passkey.added` is accepted and ignored.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Hex } from "viem";
import type { Db } from "./db.js";
import { insertEvent, type Subscriber } from "./events.js";
import { numberOf } from "./intake.js";
import { forgetPerson } from "./notifications.js";
export { keycloakAdmin, type LoginAdmin } from "./login-admin.js";

export const MAX_AGE_SECONDS = 300;

export type LoginEvent =
  | { id: string; type: "person.registered"; time: number; realm: string; personId: string; email?: string }
  | {
      id: string;
      type: "passkey.added";
      time: number;
      realm: string;
      personId: string;
      passkey: { credentialId: string; x: Hex; y: Hex };
    }
  | { id: string; type: "person.deleted"; time: number; realm: string; personId: string };

/** Checks the `Society4-Signature` header: t=<unix seconds>,v1=HMAC-SHA256(secret, "<t>.<body>"). */
export function verifySignature(secret: string, header: string | undefined, body: string, now = Date.now()): boolean {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header ?? "");
  if (!m) return false;
  if (Math.abs(now / 1000 - Number(m[1])) > MAX_AGE_SECONDS) return false;
  const want = createHmac("sha256", secret).update(`${m[1]}.${body}`).digest();
  return timingSafeEqual(want, Buffer.from(m[2], "hex"));
}

const hex32 = (v: unknown): v is Hex => typeof v === "string" && /^0x[0-9a-fA-F]{64}$/.test(v);
const text = (v: unknown, max = 200): v is string => typeof v === "string" && v.length > 0 && v.length <= max;

/** Returns the event if it has the right shape, or undefined. */
export function parseEvent(raw: unknown): LoginEvent | undefined {
  const e = raw as Record<string, unknown> | null;
  if (!e || !text(e.id) || !text(e.personId) || !text(e.realm) || typeof e.time !== "number") return undefined;
  switch (e.type) {
    case "person.registered":
    case "person.deleted":
      return e as unknown as LoginEvent;
    case "passkey.added": {
      const p = e.passkey as Record<string, unknown> | undefined;
      if (!p || !text(p.credentialId, 1024) || !hex32(p.x) || !hex32(p.y)) return undefined;
      return e as unknown as LoginEvent;
    }
    default:
      return undefined;
  }
}

/** Records one event. Returns false if it was already handled (the login may send a message twice). */
export async function recordEvent(db: Db, event: LoginEvent, subscribers: Subscriber[] = []): Promise<boolean> {
  return db.transaction(async (tx) => {
    const fresh = await tx.query("INSERT INTO login_events (id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING id", [event.id]);
    if (!fresh.rows.length) return false;
    switch (event.type) {
      case "person.registered":
        // The email is not kept: apps get it from the login when the person shares it with them.
        await numberOf(tx, event.personId);
        break;
      case "passkey.added":
        break;
      case "person.deleted": {
        // Delete the link between the person and their number. The number stays in the public log,
        // but nothing here (or in any app, once they've heard) says who it was.
        const { rows } = await tx.query<{ number: string }>("DELETE FROM people WHERE login_id = $1 RETURNING number::text", [event.personId]);
        if (rows[0]) await tx.query("DELETE FROM app_people WHERE number = $1", [rows[0].number]);
        await forgetPerson(tx, event.personId);
        // Tell every app, so they forget the person too.
        await insertEvent(tx, subscribers, "person.deleted", { personId: event.personId, number: rows[0]?.number ?? null });
        break;
      }
    }
    return true;
  });
}
