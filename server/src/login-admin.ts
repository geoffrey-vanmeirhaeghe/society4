// SPDX-License-Identifier: EUPL-1.2
// What the backbone asks of the login: a person's contact details (for an email), and an account
// reset by the admin. No runtime imports on purpose: the login's own end-to-end test uses this file.

export interface LoginAdmin {
  /**
   * Admin account reset (#70): removes the person's passkeys and emails them a link to make a new one.
   * Returns false if the login doesn't know the person.
   */
  resetAccount(personId: string): Promise<boolean>;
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
    async resetAccount(personId) {
      const user = `${base}/admin/realms/${opts.realm}/users/${encodeURIComponent(personId)}`;
      const headers = { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json" };
      const res = await fetchFn(`${user}/credentials`, { headers });
      if (res.status === 404) return false;
      if (!res.ok) throw new Error(`login credential lookup failed (${res.status})`);
      const credentials = (await res.json()) as { id: string; type: string }[];
      for (const c of credentials.filter((c) => c.type.startsWith("webauthn"))) {
        const del = await fetchFn(`${user}/credentials/${encodeURIComponent(c.id)}`, { method: "DELETE", headers });
        if (!del.ok && del.status !== 404) throw new Error(`removing a passkey failed (${del.status})`);
      }
      // Log out everywhere, then send the email with a link to make a new passkey.
      await fetchFn(`${user}/logout`, { method: "POST", headers });
      const mail = await fetchFn(`${user}/execute-actions-email?lifespan=86400`, {
        method: "PUT",
        headers,
        body: JSON.stringify(["webauthn-register-passwordless"]),
      });
      if (!mail.ok) throw new Error(`the reset email could not be sent (${mail.status})`);
      return true;
    },
  };
}
