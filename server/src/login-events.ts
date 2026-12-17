// SPDX-License-Identifier: EUPL-1.2
// Messages from the Society4 login (login/extension): a new person, a new passkey, a deleted account.
//
// The first passkey a person makes becomes their hidden wallet on Gnosis: the wallet contract checks
// that same passkey's signatures, so the person can act on-chain with the fingerprint or face they
// already use to log in. The wallet's address is then written back to the login, so every app gets
// it in its tokens (`society4_identity`).
//
// Later passkeys are only remembered here. Adding one to the wallet needs a signature from a passkey
// the wallet already trusts, so the app asks the person for that when they first use the new device.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Address, Hex } from "viem";
import type { Db } from "./db.js";
import { insertEvent, type Subscriber } from "./events.js";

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

/**
 * Records one event. Returns false if it was already handled (the login may send a message twice).
 * Nothing slow happens here: wallets are made afterwards by `createPendingWallets`.
 */
export async function recordEvent(db: Db, event: LoginEvent, subscribers: Subscriber[] = []): Promise<boolean> {
  return db.transaction(async (tx) => {
    const fresh = await tx.query("INSERT INTO login_events (id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING id", [event.id]);
    if (!fresh.rows.length) return false;
    switch (event.type) {
      case "person.registered":
        // The email is not kept: apps get it from the login when the person shares it with them.
        await tx.query("INSERT INTO people (person_id) VALUES ($1) ON CONFLICT DO NOTHING", [event.personId]);
        break;
      case "passkey.added":
        await tx.query("INSERT INTO people (person_id) VALUES ($1) ON CONFLICT DO NOTHING", [event.personId]);
        await tx.query(
          `INSERT INTO passkeys (credential_id, person_id, qx, qy) VALUES ($1, $2, $3, $4)
           ON CONFLICT (credential_id) DO NOTHING`,
          [event.passkey.credentialId, event.personId, event.passkey.x.toLowerCase(), event.passkey.y.toLowerCase()],
        );
        break;
      case "person.deleted":
        // Forget the person here. Their on-chain wallet stays (it holds no personal data).
        await tx.query("DELETE FROM people WHERE person_id = $1", [event.personId]);
        // Tell every app, so they forget the person too.
        await insertEvent(tx, subscribers, "person.deleted", { personId: event.personId });
        break;
    }
    return true;
  });
}

export interface WalletMaker {
  createWallet(qx: Hex, qy: Hex): Promise<Address>;
}

export interface LoginAdmin {
  /** Writes the person's on-chain identity into their login profile. */
  setIdentity(personId: string, wallet: Address): Promise<void>;
}

/**
 * Gives every person without a wallet one, from their first passkey, and tells the login.
 * Safe to run again: a failure leaves the person pending for the next round.
 */
export async function createPendingWallets(db: Db, chain: WalletMaker, login?: LoginAdmin, log = console) {
  const { rows } = await db.query<{ person_id: string; qx: Hex; qy: Hex }>(
    `SELECT DISTINCT ON (p.person_id) p.person_id, k.qx, k.qy
       FROM people p JOIN passkeys k ON k.person_id = p.person_id
      WHERE p.wallet IS NULL
      ORDER BY p.person_id, k.created_at, k.credential_id
      LIMIT 50`,
  );
  let made = 0;
  for (const row of rows) {
    try {
      const wallet = await chain.createWallet(row.qx, row.qy);
      await db.query("UPDATE people SET wallet = $2 WHERE person_id = $1 AND wallet IS NULL", [row.person_id, wallet]);
      made++;
    } catch (err) {
      log.warn?.(`wallet for ${row.person_id} not made yet: ${(err as Error).message}`);
    }
  }
  if (login) {
    const { rows: unsynced } = await db.query<{ person_id: string; wallet: Address }>(
      "SELECT person_id, wallet FROM people WHERE wallet IS NOT NULL AND NOT login_synced LIMIT 50",
    );
    for (const row of unsynced) {
      try {
        await login.setIdentity(row.person_id, row.wallet);
        await db.query("UPDATE people SET login_synced = true WHERE person_id = $1", [row.person_id]);
      } catch (err) {
        log.warn?.(`login not updated for ${row.person_id} yet: ${(err as Error).message}`);
      }
    }
  }
  return made;
}

/** Talks to the login's admin API with the backbone's own service account (client credentials). */
export function keycloakAdmin(opts: { url: string; realm: string; clientId: string; clientSecret: string }, fetchFn = fetch): LoginAdmin {
  const base = opts.url.replace(/\/$/, "");
  let token: { value: string; until: number } | undefined;
  async function accessToken() {
    if (token && token.until > Date.now() + 10_000) return token.value;
    const res = await fetchFn(`${base}/realms/${opts.realm}/protocol/openid-connect/token`, {
      method: "POST",
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: opts.clientId, client_secret: opts.clientSecret }),
    });
    if (!res.ok) throw new Error(`login refused the backbone's credentials (${res.status})`);
    const json = (await res.json()) as { access_token: string; expires_in: number };
    token = { value: json.access_token, until: Date.now() + json.expires_in * 1000 };
    return token.value;
  }
  return {
    async setIdentity(personId, wallet) {
      const url = `${base}/admin/realms/${opts.realm}/users/${encodeURIComponent(personId)}`;
      const headers = { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json" };
      const res = await fetchFn(url, { headers });
      if (res.status === 404) return; // deleted in the meantime: nothing to update
      if (!res.ok) throw new Error(`login user lookup failed (${res.status})`);
      const user = (await res.json()) as { attributes?: Record<string, string[]> } & Record<string, unknown>;
      const put = await fetchFn(url, {
        method: "PUT",
        headers,
        body: JSON.stringify({ ...user, attributes: { ...(user.attributes ?? {}), society4Identity: [wallet] } }),
      });
      if (!put.ok) throw new Error(`login profile update failed (${put.status})`);
    },
  };
}
