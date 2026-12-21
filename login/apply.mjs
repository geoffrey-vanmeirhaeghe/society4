#!/usr/bin/env node
// SPDX-License-Identifier: EUPL-1.2
// Applies the Society4 login configuration (this folder) to a running Keycloak.
// Safe to run again and again: it creates what is missing and updates what changed.
//
//   KEYCLOAK_URL=http://localhost:8080 KEYCLOAK_ADMIN_USER=admin KEYCLOAK_ADMIN_PASSWORD=... node apply.mjs
//
// In production use a service account instead of a password:
//   KEYCLOAK_ADMIN_CLIENT_ID=society4-config KEYCLOAK_ADMIN_CLIENT_SECRET=...
// and set SOCIETY4_LOGIN_ENV=production so the dev-only clients in clients/dev are never applied.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const readJson = (p) => JSON.parse(readFileSync(join(here, p), "utf8"));

/** Backbone rules for an app's login settings. Returns a list of problems (empty = fine). */
export function checkClient(c, { production }) {
  const problems = [];
  const name = c.clientId ?? "(no clientId)";
  if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(c.clientId ?? "")) problems.push(`${name}: clientId must be lowercase letters, digits and dashes`);
  if (c.publicClient !== true) problems.push(`${name}: must be a public client (apps use PKCE, not a secret)`);
  if (c.implicitFlowEnabled) problems.push(`${name}: implicit flow is not allowed`);
  if (c.directAccessGrantsEnabled) problems.push(`${name}: password grant is not allowed`);
  if (c.serviceAccountsEnabled) problems.push(`${name}: service accounts are not allowed for apps`);
  if (c.protocol && c.protocol !== "openid-connect") problems.push(`${name}: only OpenID Connect`);
  const uris = [...(c.redirectUris ?? []), ...(c.postLogoutRedirectUris ?? [])];
  if (!(c.redirectUris ?? []).length) problems.push(`${name}: needs at least one redirect address`);
  for (const uri of uris) {
    if (uri === "*" || uri.startsWith("*")) { problems.push(`${name}: wildcard redirect "${uri}" is not allowed`); continue; }
    const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(uri);
    const https = /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(:\d+)?\//i.test(uri);
    const appScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(uri) && !/^(https?|javascript|data|file):/i.test(uri);
    if (local && production) problems.push(`${name}: localhost redirect "${uri}" is for development only`);
    else if (!local && !https && !appScheme) problems.push(`${name}: redirect "${uri}" must use https, an app scheme, or localhost (dev)`);
  }
  return problems;
}

/** What actually goes to Keycloak for one app: PKCE forced, tokens addressed to the app only. */
export function clientRepresentation(c) {
  const { protocolMappers = [], attributes = {}, postLogoutRedirectUris = [], ...rest } = c;
  return {
    protocol: "openid-connect",
    enabled: true,
    standardFlowEnabled: true,
    implicitFlowEnabled: false,
    directAccessGrantsEnabled: false,
    serviceAccountsEnabled: false,
    frontchannelLogout: true,
    fullScopeAllowed: false,
    ...rest,
    publicClient: true,
    attributes: { ...attributes, "pkce.code.challenge.method": "S256", "post.logout.redirect.uris": postLogoutRedirectUris.join("##") },
    protocolMappers: [
      ...protocolMappers.filter((m) => m.name !== "audience: this app"),
      {
        name: "audience: this app",
        protocol: "openid-connect",
        protocolMapper: "oidc-audience-mapper",
        config: { "included.client.audience": c.clientId, "access.token.claim": "true", "id.token.claim": "false", "introspection.token.claim": "true" },
      },
    ],
  };
}

export function loadClients({ production }) {
  const files = readdirSync(join(here, "clients")).filter((f) => f.endsWith(".json")).map((f) => `clients/${f}`);
  if (!production && existsSync(join(here, "clients/dev"))) {
    files.push(...readdirSync(join(here, "clients/dev")).filter((f) => f.endsWith(".json")).map((f) => `clients/dev/${f}`));
  }
  return files.map((f) => ({ file: f, client: readJson(f) }));
}

class Admin {
  constructor(base, token) { this.base = base; this.token = token; }
  async call(method, path, body, { text = false, ok404 = false } = {}) {
    const res = await fetch(`${this.base}/admin/realms${path}`, {
      method,
      headers: { Authorization: `Bearer ${this.token}`, ...(body === undefined ? {} : { "Content-Type": text ? "text/plain" : "application/json" }) },
      body: body === undefined ? undefined : text ? body : JSON.stringify(body),
    });
    if (ok404 && res.status === 404) return null;
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
    const type = res.headers.get("content-type") ?? "";
    return type.includes("json") ? res.json() : null;
  }
}

async function adminToken(base, env) {
  const form = env.KEYCLOAK_ADMIN_CLIENT_ID
    ? { grant_type: "client_credentials", client_id: env.KEYCLOAK_ADMIN_CLIENT_ID, client_secret: env.KEYCLOAK_ADMIN_CLIENT_SECRET ?? "" }
    : { grant_type: "password", client_id: "admin-cli", username: env.KEYCLOAK_ADMIN_USER ?? "", password: env.KEYCLOAK_ADMIN_PASSWORD ?? "" };
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(`${base}/realms/master/protocol/openid-connect/token`, { method: "POST", body: new URLSearchParams(form) });
      if (res.ok) return (await res.json()).access_token;
      if (res.status === 401 || res.status === 400) throw new Error(`Keycloak refused the admin login (${res.status})`);
    } catch (e) {
      if (String(e.message).includes("refused the admin")) throw e;
    }
    if (i >= 90) throw new Error(`Keycloak not reachable at ${base}`);
    await new Promise((r) => setTimeout(r, 2000));
  }
}

/**
 * The login's email settings, from one SMTP address like the backbone's
 * (smtps://user:pass@smtp.example.eu:465 or smtp://...:587 for STARTTLS).
 */
export function smtpServer(url, from) {
  const u = new URL(url);
  if (!["smtp:", "smtps:"].includes(u.protocol)) throw new Error("SOCIETY4_SMTP_URL must start with smtp:// or smtps://");
  if (!from) throw new Error("SOCIETY4_MAIL_FROM is needed with SOCIETY4_SMTP_URL");
  const ssl = u.protocol === "smtps:";
  return {
    host: u.hostname,
    port: u.port || (ssl ? "465" : "587"),
    from,
    fromDisplayName: "Society4",
    ssl: String(ssl),
    starttls: String(!ssl),
    auth: String(!!u.username),
    ...(u.username ? { user: decodeURIComponent(u.username), password: decodeURIComponent(u.password) } : {}),
  };
}

/**
 * Creates login flows that an older realm doesn't have yet (Keycloak only takes flows when a realm is
 * created). Only flows made of plain steps; existing flows are left as they are.
 */
async function addMissingFlows(admin, r, flows, log) {
  const existing = await admin.call("GET", `${r}/authentication/flows`);
  for (const flow of flows.filter((f) => f.topLevel && !existing.some((e) => e.alias === f.alias))) {
    if (flow.authenticationExecutions.some((x) => x.authenticatorFlow)) throw new Error(`flow "${flow.alias}" has sub-flows: create it by hand`);
    const { alias, description, providerId } = flow;
    await admin.call("POST", `${r}/authentication/flows`, { alias, description, providerId, topLevel: true, builtIn: false });
    const path = `${r}/authentication/flows/${encodeURIComponent(alias)}/executions`;
    const steps = [...flow.authenticationExecutions].sort((a, b) => a.priority - b.priority);
    for (const step of steps) await admin.call("POST", `${path}/execution`, { provider: step.authenticator });
    const made = await admin.call("GET", path);
    for (const step of steps) {
      const execution = made.find((m) => m.providerId === step.authenticator);
      await admin.call("PUT", path, { ...execution, requirement: step.requirement });
    }
    log(`added login flow ${alias}`);
  }
}

async function upsertMappers(admin, path, existing, wanted) {
  for (const m of wanted) {
    const found = (existing ?? []).find((e) => e.name === m.name);
    if (found) await admin.call("PUT", `${path}/protocol-mappers/models/${found.id}`, { ...m, id: found.id });
    else await admin.call("POST", `${path}/protocol-mappers/models`, m);
  }
}

export async function apply(env = process.env, log = console.log) {
  const base = (env.KEYCLOAK_URL ?? "http://localhost:8080").replace(/\/$/, "");
  const production = env.SOCIETY4_LOGIN_ENV === "production";
  const realm = readJson("realm/realm.json");
  // Passkeys belong to one domain. In production they are made for the parent domain (e.g. society4.be),
  // so every Society4 app on a subdomain can use them. Empty = the login's own host (fine on localhost).
  if (env.SOCIETY4_PASSKEY_RP_ID) realm.webAuthnPolicyPasswordlessRpId = env.SOCIETY4_PASSKEY_RP_ID;
  // Email recovery ("lost your passkey?") needs a way to send email. Without it, the link isn't shown.
  if (env.SOCIETY4_SMTP_URL) {
    realm.smtpServer = smtpServer(env.SOCIETY4_SMTP_URL, env.SOCIETY4_MAIL_FROM);
    realm.resetPasswordAllowed = true;
  }
  const r = `/${realm.realm}`;

  const clients = loadClients({ production });
  const problems = clients.flatMap(({ file, client }) => checkClient(client, { production }).map((p) => `${file}: ${p}`));
  if (problems.length) throw new Error(`App settings break the backbone rules:\n  ${problems.join("\n  ")}`);

  const admin = new Admin(base, await adminToken(base, env));

  // 1. The realm: created once with its login flows; later runs update the settings.
  if (!(await admin.call("GET", r, undefined, { ok404: true }))) {
    await admin.call("POST", "", realm);
    log(`created realm ${realm.realm}`);
  } else {
    const { authenticationFlows, requiredActions, ...settings } = realm;
    await addMissingFlows(admin, r, authenticationFlows, log);
    await admin.call("PUT", r, settings);
    for (const a of requiredActions ?? []) {
      const found = await admin.call("GET", `${r}/authentication/required-actions/${a.alias}`, undefined, { ok404: true });
      if (found) await admin.call("PUT", `${r}/authentication/required-actions/${a.alias}`, { ...found, ...a });
    }
    log(`updated realm ${realm.realm}`);
  }

  // 2. What the login asks people and stores about them.
  await admin.call("PUT", `${r}/users/profile`, readJson("realm/user-profile.json"));

  // 3. Texts in the four languages.
  for (const f of readdirSync(join(here, "realm/messages"))) {
    const locale = f.replace(/\.json$/, "");
    for (const [key, value] of Object.entries(readJson(`realm/messages/${f}`))) {
      await admin.call("PUT", `${r}/localization/${locale}/${encodeURIComponent(key)}`, value, { text: true });
    }
  }

  // 4. Shared scopes (what every app gets in its tokens).
  const scopeIds = {};
  for (const s of readJson("realm/client-scopes.json")) {
    const { default: isDefault, protocolMappers, ...rep } = s;
    let found = (await admin.call("GET", `${r}/client-scopes`)).find((x) => x.name === s.name);
    if (found) await admin.call("PUT", `${r}/client-scopes/${found.id}`, { ...found, ...rep });
    else {
      await admin.call("POST", `${r}/client-scopes`, rep);
      found = (await admin.call("GET", `${r}/client-scopes`)).find((x) => x.name === s.name);
    }
    await upsertMappers(admin, `${r}/client-scopes/${found.id}`, found.protocolMappers, protocolMappers);
    const defaults = await admin.call("GET", `${r}/default-default-client-scopes`);
    if (isDefault && !defaults.some((d) => d.id === found.id)) await admin.call("PUT", `${r}/default-default-client-scopes/${found.id}`);
    scopeIds[s.name] = found.id;
  }

  // 5. The backbone's own account, allowed to manage people (to write their on-chain identity).
  const backboneSecret = env.SOCIETY4_BACKBONE_CLIENT_SECRET;
  if (backboneSecret) {
    if (backboneSecret.length < 32) throw new Error("SOCIETY4_BACKBONE_CLIENT_SECRET must be at least 32 characters");
    const rep = { ...readJson("realm/backbone-client.json"), secret: backboneSecret };
    const [existing] = await admin.call("GET", `${r}/clients?clientId=${rep.clientId}`);
    if (existing) await admin.call("PUT", `${r}/clients/${existing.id}`, { ...existing, ...rep });
    else await admin.call("POST", `${r}/clients`, rep);
    const [backbone] = await admin.call("GET", `${r}/clients?clientId=${rep.clientId}`);
    const account = await admin.call("GET", `${r}/clients/${backbone.id}/service-account-user`);
    // New users must make a passkey first; a server account can't, and its tokens would be refused.
    if (account.requiredActions?.length) await admin.call("PUT", `${r}/users/${account.id}`, { ...account, requiredActions: [] });
    const [realmMgmt] = await admin.call("GET", `${r}/clients?clientId=realm-management`);
    const roles = await admin.call("GET", `${r}/clients/${realmMgmt.id}/roles`);
    const wanted = roles.filter((x) => ["manage-users", "view-users"].includes(x.name));
    await admin.call("POST", `${r}/users/${account.id}/role-mappings/clients/${realmMgmt.id}`, wanted);
    // Since Keycloak 26.8.2 the admin API only accepts tokens that carry the kc-admin-api scope.
    const adminScope = (await admin.call("GET", `${r}/client-scopes`)).find((x) => x.name === "kc-admin-api");
    if (adminScope) {
      const has = await admin.call("GET", `${r}/clients/${backbone.id}/default-client-scopes`);
      if (!has.some((d) => d.id === adminScope.id)) await admin.call("PUT", `${r}/clients/${backbone.id}/default-client-scopes/${adminScope.id}`);
    }
    // Full scope is off, so the token only carries roles mapped here: exactly these two.
    await admin.call("POST", `${r}/clients/${backbone.id}/scope-mappings/clients/${realmMgmt.id}`, wanted);
    log(`${existing ? "updated" : "added"} backbone account ${rep.clientId}`);
  } else {
    log("SOCIETY4_BACKBONE_CLIENT_SECRET not set: backbone account skipped");
  }

  // 6. Apps.
  for (const { file, client } of clients) {
    const rep = clientRepresentation(client);
    const [existing] = await admin.call("GET", `${r}/clients?clientId=${encodeURIComponent(rep.clientId)}`);
    let id = existing?.id;
    if (existing) {
      const { protocolMappers, ...rest } = rep;
      await admin.call("PUT", `${r}/clients/${id}`, { ...existing, ...rest });
      await upsertMappers(admin, `${r}/clients/${id}`, existing.protocolMappers, protocolMappers);
    } else {
      await admin.call("POST", `${r}/clients`, rep);
      id = (await admin.call("GET", `${r}/clients?clientId=${encodeURIComponent(rep.clientId)}`))[0].id;
    }
    const has = await admin.call("GET", `${r}/clients/${id}/default-client-scopes`);
    for (const scopeId of Object.values(scopeIds)) {
      if (!has.some((d) => d.id === scopeId)) await admin.call("PUT", `${r}/clients/${id}/default-client-scopes/${scopeId}`);
    }
    log(`${existing ? "updated" : "added"} app ${rep.clientId} (${file})`);
  }
  log("Society4 login configuration applied.");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  apply().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
