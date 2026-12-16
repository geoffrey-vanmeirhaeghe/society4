// SPDX-License-Identifier: EUPL-1.2
// "Log in with Society4" for the web app, done on the server (backend for frontend):
// the browser only ever holds an encrypted, http-only session cookie, never the tokens themselves.
import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { EncryptJWT, createRemoteJWKSet, jwtDecrypt, jwtVerify } from "jose";

export interface Session {
  /** Stable Society4 person id. */
  sub: string;
  name?: string;
  locale?: string;
  /** Access token for calling this app's own server (sent as a Bearer token). */
  accessToken: string;
}

export const SESSION_COOKIE = "s4_session";
const FLOW_COOKIE = "s4_login";

export function settings() {
  const env = process.env;
  const missing = ["SOCIETY4_ISSUER", "SOCIETY4_CLIENT_ID", "APP_URL", "SESSION_SECRET"].filter((k) => !env[k]);
  if (missing.length) throw new Error(`Missing settings: ${missing.join(", ")} (see .env.example)`);
  if (env.SESSION_SECRET!.length < 32) throw new Error("SESSION_SECRET must be at least 32 characters");
  const appUrl = env.APP_URL!.replace(/\/$/, "");
  return {
    issuer: env.SOCIETY4_ISSUER!.replace(/\/$/, ""),
    clientId: env.SOCIETY4_CLIENT_ID!,
    appUrl,
    redirectUri: `${appUrl}/api/auth/callback`,
    secure: appUrl.startsWith("https://"),
    key: createHash("sha256").update(env.SESSION_SECRET!).digest(),
  };
}

let discovery: Promise<{ authorization_endpoint: string; token_endpoint: string; jwks_uri: string; issuer: string }> | undefined;
export function discover() {
  const { issuer } = settings();
  discovery ??= fetch(`${issuer}/.well-known/openid-configuration`).then(async (r) => {
    if (!r.ok) throw new Error(`Society4 login not reachable at ${issuer}`);
    const meta = await r.json();
    if (meta.issuer?.replace(/\/$/, "") !== issuer) throw new Error("Society4 login reports a different issuer");
    return meta;
  });
  discovery.catch(() => (discovery = undefined));
  return discovery;
}

async function seal(payload: Record<string, unknown>, maxAge: number) {
  return new EncryptJWT(payload)
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setIssuedAt()
    .setExpirationTime(`${maxAge}s`)
    .encrypt(settings().key);
}
async function open<T>(value: string | undefined): Promise<T | null> {
  if (!value) return null;
  try {
    return (await jwtDecrypt(value, settings().key)).payload as T;
  } catch {
    return null;
  }
}

/** Only allow returning to a path on this site, never to another site. */
export function safeReturnTo(value: string | null | undefined) {
  return value && value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\") ? value : "/";
}

/** Step 1: send the person to the Society4 login, with PKCE. */
export async function startLogin(returnTo: string, uiLocale: string) {
  const s = settings();
  const meta = await discover();
  const state = randomBytes(16).toString("base64url");
  const nonce = randomBytes(16).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  (await cookies()).set(FLOW_COOKIE, await seal({ state, nonce, verifier, returnTo: safeReturnTo(returnTo) }, 600), {
    httpOnly: true,
    sameSite: "lax",
    secure: s.secure,
    path: "/api/auth",
    maxAge: 600,
  });
  const url = new URL(meta.authorization_endpoint);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: s.clientId,
    redirect_uri: s.redirectUri,
    scope: "openid profile",
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
    ui_locales: uiLocale,
  }).toString();
  return url;
}

/** Step 2: the login sends the person back with a code; swap it for tokens and start a session. */
export async function finishLogin(params: URLSearchParams): Promise<string> {
  const s = settings();
  const jar = await cookies();
  const flow = await open<{ state: string; nonce: string; verifier: string; returnTo: string }>(jar.get(FLOW_COOKIE)?.value);
  jar.delete({ name: FLOW_COOKIE, path: "/api/auth" });
  if (!flow || params.get("state") !== flow.state || !params.get("code")) throw new Error("Login could not be completed");

  const meta = await discover();
  const res = await fetch(meta.token_endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: params.get("code")!,
      redirect_uri: s.redirectUri,
      client_id: s.clientId,
      code_verifier: flow.verifier,
    }),
  });
  if (!res.ok) throw new Error("Login could not be completed");
  const tokens = (await res.json()) as { id_token: string; access_token: string; expires_in?: number };
  const { payload } = await jwtVerify(tokens.id_token, createRemoteJWKSet(new URL(meta.jwks_uri)), {
    issuer: s.issuer,
    audience: s.clientId,
  });
  if (payload.nonce !== flow.nonce) throw new Error("Login could not be completed");

  const maxAge = Math.min(tokens.expires_in ?? 3600, 8 * 3600);
  const session: Session = {
    sub: payload.sub!,
    name: typeof payload.name === "string" ? payload.name : undefined,
    locale: typeof payload.locale === "string" ? payload.locale : undefined,
    accessToken: tokens.access_token,
  };
  jar.set(SESSION_COOKIE, await seal({ ...session }, maxAge), {
    httpOnly: true,
    sameSite: "lax",
    secure: s.secure,
    path: "/",
    maxAge,
  });
  return flow.returnTo;
}

export async function getSession(): Promise<Session | null> {
  return open<Session>((await cookies()).get(SESSION_COOKIE)?.value);
}

export async function endSession() {
  (await cookies()).delete(SESSION_COOKIE);
}
