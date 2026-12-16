// SPDX-License-Identifier: EUPL-1.2
import { beforeAll, describe, expect, it } from "vitest";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type CryptoKey } from "jose";
import { buildApp } from "../src/app.ts";
import { discoverKeys } from "../src/auth.ts";
import { loadConfig } from "../src/config.ts";

const issuer = "https://login.test.society4";
const audience = "daycare-app";
let key: CryptoKey;
let otherKey: CryptoKey;
let app: ReturnType<typeof buildApp>;

async function token(claims: Record<string, unknown> = {}, opts: { iss?: string; aud?: string; exp?: string; signWith?: CryptoKey } = {}) {
  return new SignJWT({ name: "Ann", ...claims })
    .setProtectedHeader({ alg: "ES256", kid: "k1" })
    .setSubject("person-42")
    .setIssuer(opts.iss ?? issuer)
    .setAudience(opts.aud ?? audience)
    .setIssuedAt()
    .setExpirationTime(opts.exp ?? "5m")
    .sign(opts.signWith ?? key);
}

beforeAll(async () => {
  const pair = await generateKeyPair("ES256");
  key = pair.privateKey;
  otherKey = (await generateKeyPair("ES256")).privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "ES256" };
  app = buildApp({ issuer, audience, keys: createLocalJWKSet({ keys: [jwk] }) });
});

const me = (headers: Record<string, string> = {}, url = "/me") => app.inject({ method: "GET", url, headers });

describe("logging in with Society4", () => {
  it("lets a person in with a valid Society4 token", async () => {
    const res = await me({ authorization: `Bearer ${await token()}` });
    expect(res.statusCode).toBe(200);
    expect(res.json().person).toEqual({ id: "person-42", name: "Ann" });
  });

  it("refuses requests without a token", async () => {
    const res = await me();
    expect(res.statusCode).toBe(401);
    expect(res.headers["www-authenticate"]).toBe("Bearer");
  });

  it("refuses a token meant for another app", async () => {
    expect((await me({ authorization: `Bearer ${await token({}, { aud: "other-app" })}` })).statusCode).toBe(401);
  });

  it("refuses a token from another login service", async () => {
    expect((await me({ authorization: `Bearer ${await token({}, { iss: "https://evil.example" })}` })).statusCode).toBe(401);
  });

  it("refuses a forged token (wrong signature)", async () => {
    expect((await me({ authorization: `Bearer ${await token({}, { signWith: otherKey })}` })).statusCode).toBe(401);
  });

  it("refuses an expired token", async () => {
    expect((await me({ authorization: `Bearer ${await token({}, { exp: "-5m" })}` })).statusCode).toBe(401);
  });
});

describe("four languages", () => {
  it("answers in Dutch by default", async () => {
    const res = await me();
    expect(res.headers["content-language"]).toBe("nl");
    expect(res.json().message).toMatch(/Meld je aan/);
  });

  it("follows the browser language (French)", async () => {
    const res = await me({ "accept-language": "fr-BE,fr;q=0.9" });
    expect(res.json().message).toMatch(/Connecte-toi/);
  });

  it("follows ?lang= (German), also on unknown pages", async () => {
    const res = await me({}, "/nope?lang=de");
    expect(res.statusCode).toBe(404);
    expect(res.json().message).toBe("Diese Seite gibt es nicht.");
  });

  it("uses the person's own language from their Society4 account", async () => {
    const res = await me({ authorization: `Bearer ${await token({ locale: "en-GB" })}` });
    expect(res.json().greeting).toBe("Hi Ann, welcome to Society4.");
  });
});

describe("setup", () => {
  it("reports health", async () => {
    expect((await app.inject({ url: "/health" })).json()).toEqual({ ok: true });
  });

  it("refuses to start without the Society4 login settings", () => {
    expect(() => loadConfig({})).toThrow(/SOCIETY4_ISSUER, SOCIETY4_AUDIENCE/);
  });

  it("finds the login's keys through OpenID discovery and checks the issuer", async () => {
    const fake = (body: object) => (async () => new Response(JSON.stringify(body))) as typeof fetch;
    await expect(discoverKeys(issuer, fake({ issuer, jwks_uri: `${issuer}/jwks` }))).resolves.toBeTypeOf("function");
    await expect(discoverKeys(issuer, fake({ issuer: "https://evil.example", jwks_uri: "x" }))).rejects.toThrow(/different issuer/);
  });
});
