# App server

Each app team runs its own server. It keeps personal data in an encrypted database and only sends fingerprints to the chain.

- **Encrypted details:** what, when and how long are encrypted with AES-256-GCM before they reach the database. Only the server's `S4_DATA_KEY` can read them.
- **Salted fingerprints:** each entry gets a random salt, so its on-chain fingerprint can't be used to guess the details.
- **Batches:** every hour, all new entries become one Merkle tree. Its root is what goes on-chain (`ContributionLog.anchor`). Windows follow each other without overlap. The leaf format matches `ContributionLog.leaf()`.
- **Proofs:** the server can give anyone a proof that an entry is in its batch, for example to object to it.
- **Anchoring:** after each batch closes, the server puts its fingerprint on-chain, oldest first. If that fails, it retries next round.
- **Paying for people:** people's phones sign actions with a passkey. The server submits them and pays the fee:
  - `POST /wallets {qx, qy}` creates (or finds) the hidden wallet for a passkey.
  - `POST /actions/challenge {wallet, target, data, deadline}` returns what the passkey must sign.
  - `POST /actions {..., auth}` submits the signed action.
  - The server only pays for calls to the Society4 contracts it is configured with, or to the person's own wallet.

## The shared request service (backbone only)

Every contribution starts from a request. The backbone runs one request service that all apps use, with the person's login token:

| Route | What it does |
|---|---|
| `POST /requests {circle, details, helpersNeeded?}` | Ask your circle for help. The rest of the circle is notified. |
| `GET /requests?circle=` | The circle's requests (circle members only). |
| `POST /requests/:id/join` | "Me too": ask together, one helper helps everyone who asked. |
| `POST /requests/:id/offer` | Take a helper's spot. When all spots are taken the request is full. |
| `DELETE /requests/:id/helpers/:helper` | Step back as a helper, or (as someone who asked) say no thanks to one. |
| `POST /requests/:id/cancel` | The person who asked cancels (only before help is logged). |
| `POST /requests/:id/done/challenge` | What the helper's passkey must sign to say "I did it". |
| `POST /requests/:id/done {challenge, assertion, note?}` | Log the help: one entry per person who asked, each of them is notified. |
| `POST /schedules {circle, details, members, everyDays, firstAt}` | Propose a rotation. It starts when everyone in it said yes. |
| `POST /schedules/:id/agree`, `/stop` | Say yes to a rotation, or stop it. |
| `POST /requests/:id/skip` | A rotation turn didn't happen: the host or anyone it was for says so, and nothing is logged. |

**Rotations that count by themselves (app option, off by default).** An app can create a rotation with `autoConfirmAfterHours` (1 to 168). Each turn is then logged that many hours after it, without the host confirming, unless someone skipped it first. Everyone it was for is told and can still object for 7 days. Everyone in the rotation sees this setting when they say yes to it.

Each hour, everyone who asked becomes a leaf `(circle, person, request fingerprint)` in one Merkle tree, and its root goes on-chain (`RequestLog.anchor`). The contribution log only counts an entry when the person helped is proven to have asked, in a window that started before the help was logged.

## Settings

| Variable | What it is |
|---|---|
| `S4_DATA_KEY` | 32-byte key (base64) that locks the stored details. Required. |
| `DATABASE_URL` | PostgreSQL connection. |
| `S4_RPC_URL` | Gnosis (or Chiado test network) RPC. Leave empty to run without the chain. |
| `S4_SERVER_KEY` | The server's own key, holding a little xDAI for fees. |
| `S4_APP_ID` | This app's number in `ContributionLog`. |
| `S4_IDENTITY`, `S4_CIRCLES`, `S4_CONTRIBUTION_LOG`, `S4_PASSKEY_FACTORY` | Contract addresses. |
| `S4_REQUEST_LOG` | Backbone only: the `RequestLog` contract. Turns on the request service (with the login settings). |
| `S4_PASSKEY_RP_ID` | Backbone only: the domain the Society4 passkeys belong to (e.g. `society4.be`). |
| `S4_PASSKEY_ORIGINS` | Backbone only: comma-separated web origins of Society4 apps whose passkey signatures count. |
| `S4_ACCEPTED_CLIENTS` | Backbone only: login client ids of the approved apps whose login tokens the backbone accepts, comma-separated. A token made for any other app is refused. Empty: none. |
| `S4_ACTIONS_PER_HOUR`, `S4_ACTIONS_PER_DAY` | With the login on, creating a wallet or relaying an action needs a login; these cap how many per person per hour (default 30) and for the whole server per day (default 2000), so nobody can drain the fee wallet. |

## Run it

```sh
S4_DATA_KEY=$(openssl rand -base64 32) docker compose up -d
curl localhost:3000/health
```

## Develop

```sh
cd server
npm install
npm test
```

Tests use an in-memory PostgreSQL (PGlite), so no database is needed. The local-chain tests also need Foundry (`anvil`) and `forge build` in `contracts/`; without them they are skipped.
