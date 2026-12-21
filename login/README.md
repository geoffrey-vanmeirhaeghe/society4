# The Society4 login

"Log in with Society4" for every app. It runs [Keycloak](https://www.keycloak.org) with:

- **Passkeys only.** People sign up with their name and email and make a passkey (fingerprint, face or
  phone PIN). There are no passwords to forget, steal or reuse.
- **One account for all apps.** Every app gets the same stable person id (`sub`), name, language,
  profile photo, contact preference and on-chain identity (`society4_identity`).
- **Four languages.** Dutch first, then French, German and English.
- **Configuration as code.** Everything is in this folder and applied with `node apply.mjs`.
- **The Society4 extension** (`extension/`): tells the backbone when someone signs up, adds a passkey or
  deletes their account. The passkey's public key goes along, so the backbone can create the person's
  hidden wallet on Gnosis with the same passkey.

## Run it on your computer

```sh
cd login
docker compose up -d --build --wait
KEYCLOAK_ADMIN_USER=admin KEYCLOAK_ADMIN_PASSWORD=admin node apply.mjs
```

- Sign up: http://localhost:8080/realms/society4/account
- Admin console: http://localhost:8080/admin (admin / admin, only on your computer)
- For apps built from the templates: `SOCIETY4_ISSUER=http://localhost:8080/realms/society4` and client id `my-app`.

The quick stand-in login in `packages/dev-login` still works for app work that doesn't need real passkeys.

## How the pieces fit

| What | Where |
| --- | --- |
| Realm settings, login flows (passkey only), required actions | `realm/realm.json` |
| What the login asks and stores about people | `realm/user-profile.json` |
| Texts in nl/fr/de/en | `realm/messages/` |
| What every app receives in its tokens | `realm/client-scopes.json` |
| Apps allowed to use the login (one file per app) | `clients/` (see `clients/README.md`) |
| Apply all of the above, again and again | `apply.mjs` |
| Signed messages to the backbone | `extension/` |

### Lost your passkey? (email recovery)

With `SOCIETY4_SMTP_URL` (e.g. `smtps://user:pass@smtp.example.eu:465`) and `SOCIETY4_MAIL_FROM` set when the configuration is applied, the login page shows "Passkey kwijt?". The person gets a link by email (flow `society4 reset`), then makes a new passkey on the device they're using (the extension's `society4-reset-passkey` step). The backbone then moves their Society4 account to it after 14 days, and their old phone can stop that (see `server/README.md`, the open door). Without a mail server the link isn't shown.

### Messages to the backbone

Set `SOCIETY4_EVENTS_URL` and `SOCIETY4_EVENTS_SECRET` (32+ characters) for the login container.
Each message is JSON with an `id` (repeats are possible, so use it to skip duplicates), a `type`, `time`,
`realm` and `personId`:

| `type` | Extra fields | When |
| --- | --- | --- |
| `person.registered` | `email` | someone signed up |
| `passkey.added` | `passkey.credentialId`, `passkey.x`, `passkey.y` | a passkey was added (x, y: the P-256 public key for the wallet contract) |
| `person.deleted` | | the person deleted their account, or an admin removed it |

The header `Society4-Signature: t=<unix seconds>,v1=<hex>` carries `HMAC-SHA256(secret, "<t>.<body>")`.
Refuse messages with a wrong signature or a `t` more than 5 minutes off. The login retries 5 times with
growing pauses if the backbone is down.

### The backbone's own account

`apply.mjs` also creates `society4-backbone` when `SOCIETY4_BACKBONE_CLIENT_SECRET` (32+ characters) is
set. It is a server-only account: it can't log anyone in, and it may only look up and update people. The
backbone uses it to write a person's wallet address into their profile (`society4Identity`), which every
app then receives in its tokens as `society4_identity`.

The backbone server (`server/`) receives the messages when started with:

| Setting | Value |
| --- | --- |
| `S4_LOGIN_EVENTS_SECRET` | the same secret as `SOCIETY4_EVENTS_SECRET` here |
| `S4_LOGIN_URL` | the login's address, e.g. `https://login.society4.be` |
| `S4_LOGIN_CLIENT_SECRET` | the same secret as `SOCIETY4_BACKBONE_CLIENT_SECRET` |

and the login sends them to `https://<backbone server>/login-events`.

## Tests

- `extension/`: `mvn package` (reading passkey keys, signing, retries).
- `test/apply.test.mjs`: the rules for apps (public clients with PKCE, safe redirect addresses, tokens
  addressed to the app, no test app in production).
- `test/e2e.test.mjs`: a full run in a real browser with a simulated passkey: sign up, the backbone
  receiving the right public key, logging in again, someone else failing to log in, tokens refused by
  another app, and account deletion reaching the backbone.

```sh
cd login/test && npm ci && npx playwright install chromium
SOCIETY4_EVENTS_URL=http://host.docker.internal:4999/events \
SOCIETY4_EVENTS_SECRET=local-test-secret-local-test-secret-1234 docker compose -f ../docker-compose.yml up -d --build --wait
KEYCLOAK_ADMIN_USER=admin KEYCLOAK_ADMIN_PASSWORD=admin node ../apply.mjs && npm test
```

## Not yet (later steps)

- **Production setup** (https, a real hostname, backups): comes with the infrastructure layer.
- **Email** (verifying addresses, important messages): comes with notifications.
- **A second passkey** is remembered, but only becomes a key of the wallet once the person approves
  it with a passkey the wallet already trusts (an app screen for this comes later).
- **Lost all passkeys?** For now people add a second passkey (another phone, or a synced passkey) in
  their account page. Backbone recovery (backup key, eID, four people who know you) will plug in here.
- **itsme / eID** as extra identity checks, brokered through this login.
- **The Society4 look**: the default Keycloak look stays until the brand is ready.
