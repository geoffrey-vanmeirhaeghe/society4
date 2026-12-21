// The database. Works with a real PostgreSQL pool and with an in-memory PGlite for tests.

import type { Pool } from "pg";

export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  /** Runs `fn` on one connection inside a transaction; rolls back if it throws. */
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
}

/** A Db backed by a PostgreSQL connection pool. */
export function fromPool(pool: Pool): Db {
  return {
    query: async (sql, params) => (await pool.query(sql, params as unknown[])) as never,
    transaction: async (fn) => {
      const client = await pool.connect();
      const tx: Db = {
        query: async (sql, params) => (await client.query(sql, params as unknown[])) as never,
        transaction: (inner) => inner(tx),
      };
      try {
        await client.query("BEGIN");
        const result = await fn(tx);
        await client.query("COMMIT");
        return result;
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    },
  };
}

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS batches (
  id            SERIAL PRIMARY KEY,
  window_start  TIMESTAMPTZ NOT NULL,
  window_end    TIMESTAMPTZ NOT NULL,
  root          TEXT NOT NULL,
  entry_count   INTEGER NOT NULL,
  tree          JSONB NOT NULL,
  chain_batch   BIGINT,
  tx_hash       TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS entries (
  id            SERIAL PRIMARY KEY,
  circle_id     NUMERIC(78) NOT NULL,
  helper_id     NUMERIC(78) NOT NULL,
  helped_id     NUMERIC(78) NOT NULL,
  request_hash  TEXT NOT NULL,
  details_enc   TEXT NOT NULL,
  details_hash  TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  batch_id      INTEGER REFERENCES batches(id),
  leaf_index    INTEGER
);

CREATE INDEX IF NOT EXISTS entries_unbatched ON entries (created_at) WHERE batch_id IS NULL;

-- People known from the Society4 login. Only ids and public keys: no names, no email.
CREATE TABLE IF NOT EXISTS people (
  person_id     TEXT PRIMARY KEY,
  wallet        TEXT,
  login_synced  BOOLEAN NOT NULL DEFAULT false,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS passkeys (
  credential_id TEXT PRIMARY KEY,
  person_id     TEXT NOT NULL REFERENCES people(person_id) ON DELETE CASCADE,
  qx            TEXT NOT NULL,
  qy            TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The shared event channel: what happened, and who still has to hear about it.
CREATE TABLE IF NOT EXISTS events (
  id            BIGSERIAL PRIMARY KEY,
  type          TEXT NOT NULL,
  data          JSONB NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS deliveries (
  event_id      BIGINT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  app           TEXT NOT NULL,
  attempts      INTEGER NOT NULL DEFAULT 0,
  next_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  delivered_at  TIMESTAMPTZ,
  gave_up_at    TIMESTAMPTZ,
  PRIMARY KEY (event_id, app)
);

CREATE INDEX IF NOT EXISTS deliveries_due ON deliveries (next_at) WHERE delivered_at IS NULL AND gave_up_at IS NULL;

-- Notifications. The backbone stores no email addresses: it asks the login when an email must go out.
CREATE TABLE IF NOT EXISTS devices (
  id            BIGSERIAL PRIMARY KEY,
  person_id     TEXT NOT NULL,
  kind          TEXT NOT NULL,          -- 'web' (Web Push) or 'expo' (iOS/Android via Expo)
  address       TEXT NOT NULL UNIQUE,   -- push endpoint or Expo push token
  keys          JSONB,                  -- Web Push encryption keys
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS notification_prefs (
  person_id     TEXT PRIMARY KEY,
  prefs         JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id            BIGSERIAL PRIMARY KEY,
  person_id     TEXT NOT NULL,
  topic         TEXT NOT NULL,
  channel       TEXT NOT NULL,          -- 'push' or 'email'
  attempts      INTEGER NOT NULL DEFAULT 0,
  next_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at       TIMESTAMPTZ,
  gave_up_at    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS notifications_due ON notifications (next_at) WHERE sent_at IS NULL AND gave_up_at IS NULL;

-- The shared request service. Every contribution starts from a request: one person asks, several
-- ask together, or a rotation the circle agreed on asks on their behalf. Details are encrypted,
-- only a salted fingerprint goes on-chain, one leaf per person who asked.
CREATE TABLE IF NOT EXISTS request_batches (
  id            SERIAL PRIMARY KEY,
  window_start  TIMESTAMPTZ NOT NULL,
  window_end    TIMESTAMPTZ NOT NULL,
  root          TEXT NOT NULL,
  leaf_count    INTEGER NOT NULL,
  tree          JSONB NOT NULL,
  chain_batch   BIGINT,
  tx_hash       TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS schedules (
  id            BIGSERIAL PRIMARY KEY,
  circle_id     NUMERIC(78) NOT NULL,
  details_enc   TEXT NOT NULL,
  members       JSONB NOT NULL,         -- rotation order: [{ loginId, personId }]
  every_days    INTEGER NOT NULL,
  next_at       TIMESTAMPTZ NOT NULL,
  next_turn     INTEGER NOT NULL DEFAULT 0,
  state         TEXT NOT NULL DEFAULT 'waiting', -- waiting (for everyone's yes), active, stopped
  created_by    TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS schedule_agreements (
  schedule_id   BIGINT NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
  login_id      TEXT NOT NULL,
  PRIMARY KEY (schedule_id, login_id)
);

CREATE TABLE IF NOT EXISTS requests (
  id             BIGSERIAL PRIMARY KEY,
  circle_id      NUMERIC(78) NOT NULL,
  fingerprint    TEXT NOT NULL UNIQUE,
  details_enc    TEXT NOT NULL,
  helpers_needed INTEGER NOT NULL DEFAULT 1,
  state          TEXT NOT NULL DEFAULT 'open', -- open, full, done, cancelled
  schedule_id    BIGINT REFERENCES schedules(id) ON DELETE SET NULL,
  created_by     TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS request_askers (
  request_id    BIGINT NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
  login_id      TEXT NOT NULL,
  person_id     NUMERIC(78) NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  batch_id      INTEGER REFERENCES request_batches(id),
  leaf_index    INTEGER,
  PRIMARY KEY (request_id, login_id)
);

CREATE INDEX IF NOT EXISTS request_askers_unbatched ON request_askers (created_at) WHERE batch_id IS NULL;

CREATE TABLE IF NOT EXISTS request_helpers (
  request_id    BIGINT NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
  login_id      TEXT NOT NULL,
  person_id     NUMERIC(78) NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  done_at       TIMESTAMPTZ,
  PRIMARY KEY (request_id, login_id)
);

-- "I did it" challenges handed to a helper's phone. Each can be signed once, within 10 minutes.
CREATE TABLE IF NOT EXISTS done_challenges (
  challenge     TEXT PRIMARY KEY,
  request_id    BIGINT NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
  login_id      TEXT NOT NULL,
  expires_at    TIMESTAMPTZ NOT NULL
);

-- Rotations an app set to count by themselves: a turn is logged automatically some hours after it,
-- unless the host or someone it was for said it didn't happen. Added after the first release.
ALTER TABLE schedules ADD COLUMN IF NOT EXISTS auto_after_hours INTEGER;
ALTER TABLE requests ADD COLUMN IF NOT EXISTS auto_confirm_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS requests_auto_due ON requests (auto_confirm_at) WHERE state = 'full' AND auto_confirm_at IS NOT NULL;

-- Login messages already handled, so a repeated message does nothing.
-- How far the backbone has read the chain, per watcher (e.g. account alerts).
CREATE TABLE IF NOT EXISTS chain_cursors (
  name          TEXT PRIMARY KEY,
  block         NUMERIC(78) NOT NULL
);

-- The open door (21 Dec 2026): the backbone is an identity plugin. Everyone who signs up is admitted
-- as a member once their wallet exists, and a recovery onto a passkey of the same login account
-- (made after the login's email link) is approved by the backbone: it then waits 14 days, alerts the
-- owner, and their old key can cancel it.
ALTER TABLE people ADD COLUMN IF NOT EXISTS admitted BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS email_recoveries (
  person        NUMERIC(78) NOT NULL,   -- the on-chain person id
  new_key       TEXT NOT NULL,          -- the wallet of the new passkey
  login_id      TEXT NOT NULL,
  ready_at      TIMESTAMPTZ NOT NULL,
  state         TEXT NOT NULL DEFAULT 'waiting', -- waiting, done, cancelled
  PRIMARY KEY (person, new_key)
);

CREATE TABLE IF NOT EXISTS login_events (
  id            TEXT PRIMARY KEY,
  received_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;

export async function migrate(db: Db): Promise<void> {
  for (const statement of SCHEMA.split(";").map((s) => s.trim()).filter(Boolean)) {
    await db.query(statement);
  }
}
