// SPDX-License-Identifier: EUPL-1.2
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { createDevLogin } from "../login.js";

let base, login;
before(async () => {
  login = await createDevLogin({ issuer: "http://127.0.0.1:4555" });
  await new Promise((r) => login.server.listen(4555, "127.0.0.1", r));
  base = login.issuer;
});
after(() => login.server.close());

const verifier = randomBytes(32).toString("base64url");
const challenge = createHash("sha256").update(verifier).digest("base64url");
const redirect = "http://localhost:3001/callback";

async function getCode(person = "dev-chloe") {
  const body = new URLSearchParams({ person, client_id: "my-app", redirect_uri: redirect, code_challenge: challenge, state: "xyz" });
  const res = await fetch(`${base}/authorize`, { method: "POST", body, redirect: "manual" });
  assert.equal(res.status, 302);
  const loc = new URL(res.headers.get("location"));
  assert.equal(loc.searchParams.get("state"), "xyz");
  return loc.searchParams.get("code");
}
const exchange = (code, v = verifier) =>
  fetch(`${base}/token`, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: "my-app", redirect_uri: redirect, code_verifier: v }),
  });

test("publishes OpenID discovery", async () => {
  const meta = await (await fetch(`${base}/.well-known/openid-configuration`)).json();
  assert.equal(meta.issuer, base);
  assert.deepEqual(meta.code_challenge_methods_supported, ["S256"]);
});

test("login page requires PKCE", async () => {
  const res = await fetch(`${base}/authorize?response_type=code&client_id=my-app&redirect_uri=${redirect}`);
  assert.equal(res.status, 400);
});

test("full login flow gives a token the server template accepts", async () => {
  const res = await exchange(await getCode());
  const { access_token } = await res.json();
  const keys = createRemoteJWKSet(new URL(`${base}/jwks`));
  const { payload } = await jwtVerify(access_token, keys, { issuer: base, audience: "my-app" });
  assert.equal(payload.sub, "dev-chloe");
  assert.equal(payload.locale, "fr");
});

test("a wrong PKCE verifier is refused, and a code works only once", async () => {
  const code = await getCode();
  assert.equal((await exchange(code, "wrong")).status, 400);
  assert.equal((await exchange(code)).status, 400);
});

test("refuses to run in production", async () => {
  process.env.NODE_ENV = "production";
  await assert.rejects(createDevLogin(), /production/);
  delete process.env.NODE_ENV;
});
