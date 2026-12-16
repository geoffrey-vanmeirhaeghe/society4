import { PGlite } from "@electric-sql/pglite";
import { randomBytes } from "node:crypto";
import { migrate, type Db } from "../src/db.js";

/** A fresh in-memory PostgreSQL for each test. */
export async function testDb(): Promise<Db> {
  const pg = new PGlite();
  const wrap = (q: Pick<PGlite, "query">): Db["query"] => (sql, params) => q.query(sql, params) as never;
  const db: Db = {
    query: wrap(pg),
    transaction: (fn) => pg.transaction((tx) => fn({ query: wrap(tx), transaction: (inner) => inner(db) })),
  };
  await migrate(db);
  return db;
}

export const testKey = () => randomBytes(32);
