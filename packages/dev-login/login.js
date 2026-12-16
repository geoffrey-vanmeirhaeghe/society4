// SPDX-License-Identifier: EUPL-1.2
// A stand-in for "Log in with Society4" so apps can be built and tested before the real login
// exists, and without real accounts. It speaks the same OpenID Connect (authorization code + PKCE)
// as the real login will, but anyone can pick any test person. NEVER run it in production.
import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { SignJWT, exportJWK, generateKeyPair } from "jose";

export const TEST_PEOPLE = [
  { id: "dev-ann", name: "Ann Peeters", locale: "nl" },
  { id: "dev-bart", name: "Bart Janssens", locale: "nl" },
  { id: "dev-chloe", name: "Chloé Dubois", locale: "fr" },
  { id: "dev-dieter", name: "Dieter Schmitz", locale: "de" },
  { id: "dev-emma", name: "Emma Walsh", locale: "en" },
];

const b64url = (buf) => Buffer.from(buf).toString("base64url");
const escape = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export async function createDevLogin({ issuer = "http://localhost:4000", tokenMinutes = 60 } = {}) {
  if (process.env.NODE_ENV === "production") throw new Error("dev-login refuses to run in production");
  issuer = issuer.replace(/\/$/, "");
  const { privateKey, publicKey } = await generateKeyPair("ES256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "dev", alg: "ES256", use: "sig" };
  const codes = new Map();

  async function issue(person, audience, extra = {}) {
    return new SignJWT({ name: person.name, locale: person.locale, ...extra })
      .setProtectedHeader({ alg: "ES256", kid: "dev" })
      .setIssuer(issuer)
      .setSubject(person.id)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime(`${tokenMinutes}m`)
      .sign(privateKey);
  }

  const discovery = {
    issuer,
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    jwks_uri: `${issuer}/jwks`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code"],
    code_challenge_methods_supported: ["S256"],
    subject_types_supported: ["public"],
    id_token_signing_alg_values_supported: ["ES256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: ["openid", "profile"],
    claims_supported: ["sub", "name", "locale"],
  };

  function page(params) {
    const hidden = Object.entries(params)
      .map(([k, v]) => `<input type="hidden" name="${escape(k)}" value="${escape(v)}">`)
      .join("");
    const people = TEST_PEOPLE.map(
      (p) => `<li><button name="person" value="${p.id}">${escape(p.name)} <small>(${p.locale})</small></button></li>`,
    ).join("");
    return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Society4 dev login</title>
<style>body{font-family:system-ui;max-width:420px;margin:40px auto;padding:0 20px;background:#f6f1e9;color:#1f2a24}
ul{list-style:none;padding:0}button{width:100%;padding:14px;margin:6px 0;font-size:16px;border-radius:12px;border:1px solid #8c8577;background:#fffdf9;cursor:pointer}
button:focus-visible{outline:3px solid #2f6b4f;outline-offset:2px}.warn{background:#f8ecd6;padding:10px 14px;border-radius:12px}</style>
<main><h1>Society4 dev login</h1><p class="warn">Development only. Pick a test person to log in as <strong>${escape(params.client_id)}</strong>.</p>
<form method="post" action="/authorize">${hidden}<ul>${people}</ul></form></main></html>`;
  }

  async function readForm(req) {
    let body = "";
    for await (const chunk of req) body += chunk;
    return Object.fromEntries(new URLSearchParams(body));
  }

  function send(res, status, body, headers = {}) {
    const json = typeof body !== "string";
    res.writeHead(status, {
      "content-type": json ? "application/json" : "text/html; charset=utf-8",
      "access-control-allow-origin": "*",
      "cache-control": "no-store",
      ...headers,
    });
    res.end(json ? JSON.stringify(body) : body);
  }

  async function handle(req, res) {
    const url = new URL(req.url, issuer);
    if (req.method === "OPTIONS") return send(res, 204, "", { "access-control-allow-headers": "*" });
    if (url.pathname === "/.well-known/openid-configuration") return send(res, 200, discovery);
    if (url.pathname === "/jwks") return send(res, 200, { keys: [jwk] });

    if (url.pathname === "/authorize" && req.method === "GET") {
      const p = Object.fromEntries(url.searchParams);
      if (p.response_type !== "code" || !p.client_id || !p.redirect_uri || p.code_challenge_method !== "S256" || !p.code_challenge)
        return send(res, 400, { error: "invalid_request", error_description: "code flow with PKCE (S256) required" });
      return send(res, 200, page(p));
    }

    if (url.pathname === "/authorize" && req.method === "POST") {
      const f = await readForm(req);
      const person = TEST_PEOPLE.find((p) => p.id === f.person);
      if (!person) return send(res, 400, { error: "invalid_request" });
      const code = b64url(randomBytes(24));
      codes.set(code, { person, client_id: f.client_id, redirect_uri: f.redirect_uri, challenge: f.code_challenge, nonce: f.nonce, at: Date.now() });
      const back = new URL(f.redirect_uri);
      back.searchParams.set("code", code);
      if (f.state) back.searchParams.set("state", f.state);
      back.searchParams.set("iss", issuer);
      return send(res, 302, "", { location: back.toString() });
    }

    if (url.pathname === "/token" && req.method === "POST") {
      const f = await readForm(req);
      const entry = codes.get(f.code);
      codes.delete(f.code); // a code works once
      const verifierOk = entry && createHash("sha256").update(f.code_verifier ?? "").digest("base64url") === entry.challenge;
      if (f.grant_type !== "authorization_code" || !entry || entry.client_id !== f.client_id || entry.redirect_uri !== f.redirect_uri || !verifierOk || Date.now() - entry.at > 60_000)
        return send(res, 400, { error: "invalid_grant" });
      return send(res, 200, {
        token_type: "Bearer",
        expires_in: tokenMinutes * 60,
        access_token: await issue(entry.person, entry.client_id),
        id_token: await issue(entry.person, entry.client_id, entry.nonce ? { nonce: entry.nonce } : {}),
      });
    }

    // Shortcut for scripts and curl: /dev/token?person=dev-ann&audience=my-app
    if (url.pathname === "/dev/token") {
      const person = TEST_PEOPLE.find((p) => p.id === url.searchParams.get("person")) ?? TEST_PEOPLE[0];
      const audience = url.searchParams.get("audience");
      if (!audience) return send(res, 400, { error: "audience required" });
      return send(res, 200, { access_token: await issue(person, audience) });
    }

    return send(res, 404, { error: "not_found" });
  }

  const server = createServer((req, res) => handle(req, res).catch(() => send(res, 500, { error: "server_error" })));
  return { server, issuer, issue };
}
