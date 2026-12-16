// SPDX-License-Identifier: EUPL-1.2
// End-to-end test of the Society4 login, with a simulated passkey (Chrome's virtual authenticator).
//
// Needs a running login with the configuration applied (see ../README.md):
//   docker compose up -d --wait && node apply.mjs
// and the login started with SOCIETY4_EVENTS_URL=http://host.docker.internal:4999/events
// and SOCIETY4_EVENTS_SECRET=<the same value as below>.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash, createHmac, createPrivateKey, createPublicKey, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
import { createRemoteJWKSet, jwtVerify, decodeJwt } from "jose";
// The backbone server's own code for writing the identity back into the login.
import { keycloakAdmin } from "../../server/src/login-events.ts";

const LOGIN = process.env.LOGIN_URL ?? "http://localhost:8080";
const ISSUER = `${LOGIN}/realms/society4`;
const SECRET = process.env.SOCIETY4_EVENTS_SECRET ?? "local-test-secret-local-test-secret-1234";
const APP = "my-app";
const CALLBACK = "http://localhost:3000/api/auth/callback";
const SHOTS = process.env.SCREENSHOTS; // folder for screenshots, optional

const events = [];
let receiver, app, browser;

/** The backbone's side: accept only correctly signed, recent messages. */
function verifySignature(header, body) {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header ?? "");
  if (!m) return false;
  if (Math.abs(Date.now() / 1000 - Number(m[1])) > 300) return false;
  const want = createHmac("sha256", SECRET).update(`${m[1]}.${body}`).digest();
  return timingSafeEqual(want, Buffer.from(m[2], "hex"));
}

async function waitFor(fn, what, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}; got ${JSON.stringify(events)}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

before(async () => {
  receiver = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const ok = verifySignature(req.headers["society4-signature"], body);
      if (ok) events.push(JSON.parse(body));
      res.writeHead(ok ? 204 : 401).end();
    });
  });
  await new Promise((r) => receiver.listen(4999, "0.0.0.0", r));
  // Stands in for the app: the login sends people back here with a code.
  app = createServer((req, res) => res.writeHead(200, { "Content-Type": "text/plain" }).end("back in the app"));
  await new Promise((r) => app.listen(3000, "127.0.0.1", r));
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
});

after(async () => {
  await browser?.close();
  receiver?.close();
  app?.close();
});

/** A phone with a passkey store: a browser context with a virtual platform authenticator. */
async function device() {
  const ctx = await browser.newContext({ locale: "nl-BE", viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  return { ctx, page, cdp, authenticatorId };
}

/** Starts "Log in with Society4" the way the templates do (authorization code + PKCE). */
async function startLogin(page) {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const url = new URL(`${ISSUER}/protocol/openid-connect/auth`);
  Object.entries({ client_id: APP, redirect_uri: CALLBACK, response_type: "code", scope: "openid", code_challenge: challenge, code_challenge_method: "S256" })
    .forEach(([k, v]) => url.searchParams.set(k, v));
  await page.goto(url.href);
  return verifier;
}

async function finishLogin(page, verifier) {
  await page.waitForURL(`${CALLBACK}?**`, { timeout: 15000 });
  const code = new URL(page.url()).searchParams.get("code");
  assert.ok(code, "the login sends the person back to the app with a code");
  const res = await fetch(`${ISSUER}/protocol/openid-connect/token`, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "authorization_code", client_id: APP, redirect_uri: CALLBACK, code, code_verifier: verifier }),
  });
  assert.equal(res.status, 200, await res.clone().text());
  return res.json();
}

const shot = (page, name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png` }) : undefined);
const email = `ann.${Date.now()}@example.be`;
let firstDevice;

test("a new person signs up with name, email and a passkey, never a password", async () => {
  firstDevice = await device();
  const { page, cdp, authenticatorId } = firstDevice;
  const verifier = await startLogin(page);
  await shot(page, "1-login");
  assert.equal(await page.locator('input[type="password"]').count(), 0, "no password field on the login page");

  await page.getByRole("link", { name: "Registreren" }).click();
  assert.equal(await page.locator('input[type="password"]').count(), 0, "no password field when signing up");
  await page.locator("#email").fill(email);
  await page.locator("#firstName").fill("Ann");
  await page.locator("#lastName").fill("Peeters");
  await shot(page, "2-sign-up");
  await page.locator('input[type="submit"], button[type="submit"]').first().click();

  // Next step: make a passkey.
  await page.locator("#registerWebAuthn").waitFor();
  await shot(page, "3-make-passkey");
  page.once("dialog", (d) => d.accept("Telefoon van Ann"));
  await page.locator("#registerWebAuthn").click();

  const tokens = await finishLogin(page, verifier);
  const { credentials } = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
  assert.equal(credentials.length, 1, "exactly one passkey was made on the device");
  firstDevice.credential = credentials[0];

  // Tokens: signed by the login, addressed to this app, with the basic profile.
  const jwks = createRemoteJWKSet(new URL(`${ISSUER}/protocol/openid-connect/certs`));
  const { payload, protectedHeader } = await jwtVerify(tokens.access_token, jwks, { issuer: ISSUER, audience: APP });
  assert.equal(protectedHeader.alg, "ES256");
  assert.equal(payload.name, "Ann Peeters");
  assert.equal(payload.email, email);
  const id = decodeJwt(tokens.id_token);
  assert.equal(id.sub, payload.sub);
  firstDevice.personId = payload.sub;
});

test("the backbone hears about the new person and gets the passkey's public key for the wallet", async () => {
  const { personId, credential } = firstDevice;
  const registered = await waitFor(() => events.find((e) => e.type === "person.registered" && e.personId === personId), "person.registered");
  assert.equal(registered.email, email);
  const added = await waitFor(() => events.find((e) => e.type === "passkey.added" && e.personId === personId), "passkey.added");

  // The x and y sent to the backbone are the public half of the key that lives on the device.
  const priv = createPrivateKey({ key: Buffer.from(credential.privateKey, "base64"), format: "der", type: "pkcs8" });
  const jwk = createPublicKey(priv).export({ format: "jwk" });
  assert.equal(added.passkey.x, "0x" + Buffer.from(jwk.x, "base64url").toString("hex"));
  assert.equal(added.passkey.y, "0x" + Buffer.from(jwk.y, "base64url").toString("hex"));
  assert.equal(added.passkey.credentialId, Buffer.from(credential.credentialId, "base64").toString("base64url"));
  // Nothing secret travels: only ids, the email at sign-up, and public keys.
  assert.ok(!JSON.stringify(events).includes(credential.privateKey));
});

test("the same person logs in again later with only their passkey", async () => {
  const { page, ctx } = firstDevice;
  await ctx.clearCookies();
  const verifier = await startLogin(page);
  await page.locator("#authenticateWebAuthnButton").click();
  const tokens = await finishLogin(page, verifier);
  assert.equal(decodeJwt(tokens.access_token).sub, firstDevice.personId, "same person id as at sign-up");
  await shot(page, "4-back-in-app");
});

test("once the backbone has made the wallet, every app gets it in the person's tokens", async () => {
  const wallet = "0x" + "ab".repeat(20);
  const admin = keycloakAdmin({
    url: LOGIN,
    realm: "society4",
    clientId: "society4-backbone",
    clientSecret: process.env.SOCIETY4_BACKBONE_CLIENT_SECRET ?? "local-backbone-secret-local-backbone-1",
  });
  await admin.setIdentity(firstDevice.personId, wallet);
  const { page, ctx } = firstDevice;
  await ctx.clearCookies();
  const verifier = await startLogin(page);
  await page.locator("#authenticateWebAuthnButton").click();
  const tokens = await finishLogin(page, verifier);
  assert.equal(decodeJwt(tokens.access_token).society4_identity, wallet);
  assert.equal(decodeJwt(tokens.access_token).name, "Ann Peeters", "the rest of the profile is untouched");
});

test("the backbone account can't log people in or act as an app", async () => {
  const res = await fetch(`${ISSUER}/protocol/openid-connect/auth?client_id=society4-backbone&redirect_uri=${encodeURIComponent(CALLBACK)}&response_type=code&scope=openid`, { redirect: "manual" });
  assert.notEqual(res.status, 302, "no login page for the backbone account");
});

test("someone without that passkey can't log in as that person", async () => {
  const other = await device();
  await startLogin(other.page);
  await other.page.locator("#username").fill(email);
  await other.page.locator('input[type="submit"], button[type="submit"]').first().click();
  // The login now asks for the passkey; this device doesn't have it.
  await other.page.locator("#authenticateWebAuthnButton").click();
  await other.page.waitForTimeout(2000);
  assert.ok(!other.page.url().startsWith(CALLBACK), "no way back into the app without the passkey");
  await other.ctx.close();
});

test("tokens for one app are refused by another", async () => {
  const { page, ctx } = firstDevice;
  await ctx.clearCookies();
  const verifier = await startLogin(page);
  await page.locator("#authenticateWebAuthnButton").click();
  const tokens = await finishLogin(page, verifier);
  const jwks = createRemoteJWKSet(new URL(`${ISSUER}/protocol/openid-connect/certs`));
  await assert.rejects(jwtVerify(tokens.access_token, jwks, { issuer: ISSUER, audience: "some-other-app" }));
});

test("deleting the account tells the backbone, so apps can forget the person", async () => {
  // An admin removes the person (people can also do it themselves in their account page).
  const token = await fetch(`${LOGIN}/realms/master/protocol/openid-connect/token`, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "password", client_id: "admin-cli", username: process.env.KEYCLOAK_ADMIN_USER ?? "admin", password: process.env.KEYCLOAK_ADMIN_PASSWORD ?? "admin" }),
  }).then((r) => r.json());
  const res = await fetch(`${LOGIN}/admin/realms/society4/users/${firstDevice.personId}`, { method: "DELETE", headers: { Authorization: `Bearer ${token.access_token}` } });
  assert.equal(res.status, 204);
  await waitFor(() => events.find((e) => e.type === "person.deleted" && e.personId === firstDevice.personId), "person.deleted");
  await firstDevice.ctx.close();
});
