// SPDX-License-Identifier: EUPL-1.2
// Writes a person's on-chain identity into their login profile. No runtime imports on purpose:
// the login's own end-to-end test uses this file directly.
import type { Address } from "viem";

export interface LoginAdmin {
  /** Writes the person's on-chain identity into their login profile. */
  setIdentity(personId: string, wallet: Address): Promise<void>;
  /** The person's email and language, read when an email must go out (never stored here). */
  contact(personId: string): Promise<{ email?: string; locale?: string } | undefined>;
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
    async contact(personId) {
      const url = `${base}/admin/realms/${opts.realm}/users/${encodeURIComponent(personId)}`;
      const res = await fetchFn(url, { headers: { Authorization: `Bearer ${await accessToken()}` } });
      if (res.status === 404) return undefined;
      if (!res.ok) throw new Error(`login user lookup failed (${res.status})`);
      const user = (await res.json()) as { email?: string; attributes?: Record<string, string[]> };
      return { email: user.email, locale: user.attributes?.locale?.[0] };
    },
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
