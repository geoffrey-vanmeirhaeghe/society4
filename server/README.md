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

## Settings

| Variable | What it is |
|---|---|
| `S4_DATA_KEY` | 32-byte key (base64) that locks the stored details. Required. |
| `DATABASE_URL` | PostgreSQL connection. |
| `S4_RPC_URL` | Gnosis (or Chiado test network) RPC. Leave empty to run without the chain. |
| `S4_SERVER_KEY` | The server's own key, holding a little xDAI for fees. |
| `S4_APP_ID` | This app's number in `ContributionLog`. |
| `S4_IDENTITY`, `S4_CIRCLES`, `S4_CONTRIBUTION_LOG`, `S4_PASSKEY_FACTORY` | Contract addresses. |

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
