// SPDX-License-Identifier: EUPL-1.2
// The backbone rules for apps at the login, checked before anything is sent to Keycloak.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkClient, clientRepresentation, loadClients } from "../apply.mjs";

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
