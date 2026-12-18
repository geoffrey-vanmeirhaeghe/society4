// SPDX-License-Identifier: EUPL-1.2
// Moving the backbone to a new log (Chiado -> Gnosis, a Chiado reset, or an upgraded contract).
//
// The backbone keeps every app, circle update and contribution object, so moving is writing the same
// public copy again: every app with the same number, then every batch with the same window, oldest
// first, then the pauses. Stop the backbone while this runs. See contracts/MIGRATION.md.
import pg from "pg";
import type { Address, Hex } from "viem";
import { syncApps, writePending, type LogWriter } from "./batches.js";
import { appInfo, ChainClient } from "./chain.js";
import { fromPool, migrate, type Db } from "./db.js";

export async function moveLog(db: Db, log: LogWriter, info = appInfo) {
  await db.query("UPDATE apps SET on_chain = false, chain_paused = false");
  await db.query("UPDATE batches SET tx_hash = NULL");
  // Apps first, all active: batches were written while their apps were active.
  const { rows } = await db.query<{ id: string; name: string; team: string; code_url: string }>(
    "SELECT id::text, name, team, code_url FROM apps ORDER BY id",
  );
  for (const a of rows) {
    await log.registerApp(BigInt(a.id), info(a));
    await db.query("UPDATE apps SET on_chain = true WHERE id = $1", [a.id]);
  }
  const batches = await writePending(db, log);
  await syncApps(db, log, info); // and now pause what is paused
  return { apps: rows.length, batches };
}

async function main() {
  const need = (name: string) => {
    const v = process.env[name];
    if (!v) throw new Error(`${name} is not set`);
    return v;
  };
  const db = fromPool(new pg.Pool({ connectionString: need("DATABASE_URL") }));
  await migrate(db);
  const chain = new ChainClient({ rpcUrl: need("S4_RPC_URL"), serverKey: need("S4_SERVER_KEY") as Hex, log: need("S4_LOG") as Address });
  const done = await moveLog(db, chain);
  console.log(`Moved ${done.apps} apps and ${done.batches} batches to ${chain.config.log}.`);
  process.exit(0);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
