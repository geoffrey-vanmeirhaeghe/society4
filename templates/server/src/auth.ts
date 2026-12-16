// SPDX-License-Identifier: EUPL-1.2
// "Log in with Society4": this server never sees passwords or passkeys. People log in at the
// central Society4 login (OpenID Connect). The app's front end sends the access token it got
// there, and this file checks that the token is genuine, meant for this app, and still valid.
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { isLocale, type Locale } from "@society4/i18n";

export interface Person {
  /** Stable Society4 person id. The same person has the same id in every app. */
  id: string;
  /** Display name, if the person shared it with this app. */
  name?: string;
  /** Preferred language, if the person set one. */
  locale?: Locale;
}

export type Keys = JWTVerifyGetKey;

/** Finds the login service's public signing keys through OpenID Connect discovery. */
export async function discoverKeys(issuer: string, fetchFn: typeof fetch = fetch): Promise<Keys> {
  const res = await fetchFn(`${issuer}/.well-known/openid-configuration`);
  if (!res.ok) throw new Error(`Society4 login not reachable at ${issuer} (${res.status})`);
  const meta = (await res.json()) as { issuer?: string; jwks_uri?: string };
  if (meta.issuer?.replace(/\/$/, "") !== issuer) throw new Error("Society4 login reports a different issuer");
  if (!meta.jwks_uri) throw new Error("Society4 login has no jwks_uri");
  return createRemoteJWKSet(new URL(meta.jwks_uri));
}

export function tokenVerifier(opts: { issuer: string; audience: string; keys: Keys }) {
  return async function verify(token: string): Promise<Person> {
    const { payload } = await jwtVerify(token, opts.keys, {
      issuer: opts.issuer,
      audience: opts.audience,
      algorithms: ["ES256", "EdDSA", "RS256"],
      requiredClaims: ["sub", "exp"],
      clockTolerance: 30,
    });
    const locale = typeof payload.locale === "string" ? payload.locale.slice(0, 2) : undefined;
    return {
      id: payload.sub!,
      name: typeof payload.name === "string" ? payload.name : undefined,
      locale: isLocale(locale) ? locale : undefined,
    };
  };
}
