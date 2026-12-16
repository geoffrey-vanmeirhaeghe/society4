# App server

Each app team runs its own server. It keeps personal data in an encrypted database and only sends fingerprints to the chain.

- **Encrypted details:** what, when and how long are encrypted with AES-256-GCM before they reach the database. Only the server's `S4_DATA_KEY` can read them.
- **Salted fingerprints:** each entry gets a random salt, so its on-chain fingerprint can't be used to guess the details.
- **Batches:** every hour, all new entries become one Merkle tree. Its root is what goes on-chain (`ContributionLog.anchor`). Windows follow each other without overlap. The leaf format matches `ContributionLog.leaf()`.
- **Proofs:** the server can give anyone a proof that an entry is in its batch, for example to object to it.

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

Tests use an in-memory PostgreSQL (PGlite), so no database is needed.
