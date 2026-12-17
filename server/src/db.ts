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

-- Login messages already handled, so a repeated message does nothing.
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
