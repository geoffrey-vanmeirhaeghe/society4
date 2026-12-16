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
