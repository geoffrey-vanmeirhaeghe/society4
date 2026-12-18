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

/**
 * Tables from before the phase 1 redesign (#72): wallets, vouching, the request service and the old
 * contribution entries. They held test data only, so the first start after the redesign drops them.
 */
const OLD_TABLES = [
  "done_challenges", "request_helpers", "request_askers", "requests", "schedule_agreements", "schedules",
  "request_batches", "entries", "batches", "passkeys", "people", "chain_cursors",
];
const SCHEMA_VERSION = 2;

export const SCHEMA = `
-- People known from the Society4 login, and their Society4 number. Only the login id and the number:
-- no names, no email. Deleting the row deletes the link between a person and their number.
CREATE TABLE IF NOT EXISTS people (
  login_id      TEXT PRIMARY KEY,
  number        BIGSERIAL UNIQUE,
  login_synced  BOOLEAN NOT NULL DEFAULT false,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Apps register themselves. Their key is only kept as a hash.
CREATE TABLE IF NOT EXISTS apps (
  id             BIGSERIAL PRIMARY KEY,
  name           TEXT NOT NULL,
  team           TEXT NOT NULL,
  code_url       TEXT NOT NULL,
  login_client   TEXT NOT NULL UNIQUE,  -- the client id its users log in with
  key_hash       TEXT NOT NULL UNIQUE,
  paused         BOOLEAN NOT NULL DEFAULT false,
  reviewed_at    TIMESTAMPTZ,
  on_chain       BOOLEAN NOT NULL DEFAULT false,  -- registered in the log
  chain_paused   BOOLEAN NOT NULL DEFAULT false,  -- what the log says
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Who logged in to which app. An app can only name these people.
CREATE TABLE IF NOT EXISTS app_people (
  app_id        BIGINT NOT NULL REFERENCES apps(id),
  number        BIGINT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (app_id, number)
);

-- Circles, as their app last described them.
CREATE TABLE IF NOT EXISTS circles (
  id            BIGSERIAL PRIMARY KEY,
  app_id        BIGINT NOT NULL REFERENCES apps(id),
  agreement     TEXT NOT NULL,
  members       JSONB NOT NULL,
  guests        JSONB NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One window on-chain. Its id is the batch number in the log.
CREATE TABLE IF NOT EXISTS batches (
  id            INTEGER PRIMARY KEY,
  window_start  TIMESTAMPTZ NOT NULL,
  window_end    TIMESTAMPTZ NOT NULL,
  tx_hash       TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Everything an app sent, in order, until it is written on-chain (and kept after, for proofs and moves).
CREATE TABLE IF NOT EXISTS circle_updates (
  id            BIGSERIAL PRIMARY KEY,
  circle_id     BIGINT NOT NULL REFERENCES circles(id),
  app_id        BIGINT NOT NULL REFERENCES apps(id),
  agreement     TEXT NOT NULL,
  members       JSONB NOT NULL,
  guests        JSONB NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  batch_id      INTEGER REFERENCES batches(id)
);

CREATE TABLE IF NOT EXISTS contributions (
  id            BIGSERIAL PRIMARY KEY,
  circle_id     BIGINT NOT NULL REFERENCES circles(id),
  app_id        BIGINT NOT NULL REFERENCES apps(id),
  at            TIMESTAMPTZ NOT NULL,
  ref           TEXT NOT NULL,
  requestors    JSONB NOT NULL,
  contributors  JSONB NOT NULL,
  split         JSONB NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  batch_id      INTEGER REFERENCES batches(id)
);

CREATE INDEX IF NOT EXISTS circle_updates_open ON circle_updates (created_at) WHERE batch_id IS NULL;
CREATE INDEX IF NOT EXISTS contributions_open ON contributions (created_at) WHERE batch_id IS NULL;
CREATE INDEX IF NOT EXISTS contributions_app ON contributions (app_id);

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
  await db.query("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)");
  const { rows } = await db.query<{ version: number }>("SELECT max(version) AS version FROM schema_version");
  const version = rows[0]?.version ?? 0;
  if (version < SCHEMA_VERSION) {
    for (const t of OLD_TABLES) await db.query(`DROP TABLE IF EXISTS ${t} CASCADE`);
  }
  for (const statement of SCHEMA.split(";").map((s) => s.trim()).filter(Boolean)) {
    await db.query(statement);
  }
  if (version < SCHEMA_VERSION) await db.query("INSERT INTO schema_version (version) VALUES ($1)", [SCHEMA_VERSION]);
}
