// SPDX-License-Identifier: EUPL-1.2
// The backbone rules for apps at the login, checked before anything is sent to Keycloak.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkClient, clientRepresentation, loadClients, smtpServer } from "../apply.mjs";

const good = {
  clientId: "daycare",
  publicClient: true,
  redirectUris: ["https://daycare.example.be/api/auth/callback", "be.example.daycare://auth"],
};

test("a normal app passes", () => {
  assert.deepEqual(checkClient(good, { production: true }), []);
});

test("apps can't hold a login secret or use old, unsafe ways of logging in", () => {
  assert.match(checkClient({ ...good, publicClient: false }, { production: true }).join(), /public client/);
  assert.match(checkClient({ ...good, implicitFlowEnabled: true }, { production: true }).join(), /implicit/);
  assert.match(checkClient({ ...good, directAccessGrantsEnabled: true }, { production: true }).join(), /password grant/);
  assert.match(checkClient({ ...good, serviceAccountsEnabled: true }, { production: true }).join(), /service accounts/);
});

test("people can only be sent back to addresses the app really owns", () => {
  const check = (uri, production = true) => checkClient({ ...good, redirectUris: [uri] }, { production }).join();
  assert.match(check("*"), /wildcard/);
  assert.match(check("http://daycare.example.be/cb"), /must use https/);
  assert.match(check("javascript://alert(1)"), /must use https/);
  assert.match(check("http://localhost:3000/cb"), /development only/);
  assert.equal(check("http://localhost:3000/cb", false), "");
  assert.match(checkClient({ ...good, redirectUris: [] }, { production: true }).join(), /at least one/);
});

test("tokens are always addressed to the app itself, and PKCE is always on", () => {
  const rep = clientRepresentation({ ...good, publicClient: true });
  const audience = rep.protocolMappers.find((m) => m.protocolMapper === "oidc-audience-mapper");
  assert.equal(audience.config["included.client.audience"], "daycare");
  assert.equal(rep.attributes["pkce.code.challenge.method"], "S256");
  assert.equal(rep.fullScopeAllowed, false);
  assert.equal(rep.directAccessGrantsEnabled, false);
});

test("the dev-only test app is never applied in production", () => {
  assert.ok(loadClients({ production: false }).some((c) => c.client.clientId === "my-app"));
  assert.ok(!loadClients({ production: true }).some((c) => c.client.clientId === "my-app"));
});

test("every app file in clients/ follows the rules", () => {
  for (const { file, client } of loadClients({ production: false })) {
    assert.deepEqual(checkClient(client, { production: file.startsWith("clients/") && !file.startsWith("clients/dev/") }), [], file);
  }
});

test("email recovery uses the backbone's mail server address", () => {
  assert.deepEqual(smtpServer("smtps://ann%40x.eu:p%40ss@smtp.example.eu:465", "login@society4.be"), {
    host: "smtp.example.eu", port: "465", from: "login@society4.be", fromDisplayName: "Society4",
    ssl: "true", starttls: "false", auth: "true", user: "ann@x.eu", password: "p@ss",
  });
  assert.equal(smtpServer("smtp://smtp.example.eu", "a@b.be").port, "587");
  assert.throws(() => smtpServer("https://x", "a@b.be"));
  assert.throws(() => smtpServer("smtp://x"));
});

test("the realm has the email recovery flow, ending in a new passkey", async () => {
  const { readFileSync } = await import("node:fs");
  const realm = JSON.parse(readFileSync(new URL("../realm/realm.json", import.meta.url), "utf8"));
  const flow = realm.authenticationFlows.find((f) => f.alias === realm.resetCredentialsFlow);
  assert.deepEqual(flow.authenticationExecutions.map((x) => x.authenticator), ["reset-credentials-choose-user", "reset-credential-email", "society4-reset-passkey"]);
  assert.equal(realm.resetPasswordAllowed, false, "only switched on when the login can send email");
});
