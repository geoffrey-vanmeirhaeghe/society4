// SPDX-License-Identifier: EUPL-1.2
// Batches: everything apps sent in one time window goes on-chain together (Society4Log.writeBatch).
// Windows follow each other without gaps, and are kept in the database, so the same batches can be
// written again on a new network (migrate.ts).
import type { Db } from "./db.js";

/**
 * Windows close this far behind the backbone's clock, so a window never ends "in the future" for a
 * chain whose clock is a little behind, and objects still being saved make the next window.
 */
export const CLOCK_MARGIN_MS = 60_000;

/** Keeps one transaction well within a block. Busier windows are cut into several batches. */
export const MAX_OBJECTS_PER_BATCH = 200;

export interface BatchCircle {
  app: bigint;
  circle: bigint;
  agreement: `0x${string}`;
  members: bigint[];
  guests: bigint[];
}

export interface BatchContribution {
  app: bigint;
  circle: bigint;
  at: bigint;
  ref: `0x${string}`;
  requestors: bigint[];
  contributors: bigint[];
  split: number[];
}

export interface Batch {
  id: number;
  windowStart: Date;
  windowEnd: Date;
  circles: BatchCircle[];
  contributions: BatchContribution[];
}

const seconds = (d: Date) => Math.floor(d.getTime() / 1000);
const fromSeconds = (s: number) => new Date(s * 1000);

interface Item {
  kind: "circle" | "contribution";
  id: string;
  created_at: Date;
}

/**
 * Closes a batch with everything received before `now` (whole seconds) that isn't in a batch yet.
 * Objects of paused apps wait until the app is resumed. Returns undefined when there is nothing.
 */
export async function buildBatch(db: Db, now: Date): Promise<Batch | undefined> {
  return db.transaction(async (tx) => {
    const { rows: prev } = await tx.query<{ id: number; window_end: Date }>(
      "SELECT id, window_end FROM batches ORDER BY id DESC LIMIT 1",
    );
    let end = seconds(now);
    const { rows: items } = await tx.query<Item>(
      `SELECT * FROM (
         SELECT 'circle' AS kind, u.id::text, u.created_at FROM circle_updates u JOIN apps a ON a.id = u.app_id
          WHERE u.batch_id IS NULL AND NOT a.paused AND a.on_chain AND u.created_at < $1
         UNION ALL
         SELECT 'contribution', c.id::text, c.created_at FROM contributions c JOIN apps a ON a.id = c.app_id
          WHERE c.batch_id IS NULL AND NOT a.paused AND a.on_chain AND c.created_at < $1
       ) x ORDER BY created_at, kind, id::bigint LIMIT $2`,
      [fromSeconds(end), MAX_OBJECTS_PER_BATCH + 1],
    );
    if (!items.length) return undefined;
    const start = prev[0] ? seconds(new Date(prev[0].window_end)) : seconds(new Date(items[0].created_at));
    // Too many: end the window at the first object that doesn't fit (if that leaves something in it).
    if (items.length > MAX_OBJECTS_PER_BATCH) {
      const cut = seconds(new Date(items[MAX_OBJECTS_PER_BATCH].created_at));
      if (cut > start) end = cut;
    }
    if (end <= start) return undefined; // nothing new since the last window: wait a second
    const id = (prev[0]?.id ?? 0) + 1;
    await tx.query("INSERT INTO batches (id, window_start, window_end) VALUES ($1, $2, $3)", [id, fromSeconds(start), fromSeconds(end)]);
    // Everything in the window, from apps that can write, joins the batch.
    const inWindow = `batch_id IS NULL AND created_at < $2 AND app_id IN (SELECT id FROM apps WHERE NOT paused AND on_chain)`;
    await tx.query(`UPDATE circle_updates SET batch_id = $1 WHERE ${inWindow}`, [id, fromSeconds(end)]);
    await tx.query(`UPDATE contributions SET batch_id = $1 WHERE ${inWindow}`, [id, fromSeconds(end)]);
    return loadBatch(tx, id);
  });
}

/** A stored batch, exactly as it is (or will be) on-chain. */
export async function loadBatch(db: Db, id: number): Promise<Batch> {
  const { rows: b } = await db.query<{ window_start: Date; window_end: Date }>(
    "SELECT window_start, window_end FROM batches WHERE id = $1",
    [id],
  );
  if (!b.length) throw new Error(`no batch ${id}`);
  const { rows: circles } = await db.query<{ app_id: string; circle_id: string; agreement: string; members: string[]; guests: string[] }>(
    "SELECT app_id::text, circle_id::text, agreement, members, guests FROM circle_updates WHERE batch_id = $1 ORDER BY id",
    [id],
  );
  const { rows: contributions } = await db.query<{
    app_id: string;
    circle_id: string;
    at: Date;
    ref: string;
    requestors: string[];
    contributors: string[];
    split: number[];
  }>("SELECT app_id::text, circle_id::text, at, ref, requestors, contributors, split FROM contributions WHERE batch_id = $1 ORDER BY id", [id]);
  const big = (list: string[]) => list.map((n) => BigInt(n));
  return {
    id,
    windowStart: new Date(b[0].window_start),
    windowEnd: new Date(b[0].window_end),
    circles: circles.map((c) => ({
      app: BigInt(c.app_id),
      circle: BigInt(c.circle_id),
      agreement: c.agreement as `0x${string}`,
      members: big(c.members),
      guests: big(c.guests),
    })),
    contributions: contributions.map((c) => ({
      app: BigInt(c.app_id),
      circle: BigInt(c.circle_id),
      at: BigInt(seconds(new Date(c.at))),
      ref: c.ref as `0x${string}`,
      requestors: big(c.requestors),
      contributors: big(c.contributors),
      split: c.split,
    })),
  };
}

/** What the backbone needs from the chain. */
export interface LogWriter {
  registerApp(app: bigint, info: `0x${string}`): Promise<void>;
  setPaused(app: bigint, paused: boolean): Promise<void>;
  writeBatch(batch: Batch): Promise<{ txHash: `0x${string}`; chainBatch: bigint }>;
}

/** Puts app registrations and pauses on-chain, so the log knows them before the next batch. */
export async function syncApps(db: Db, log: LogWriter, info: (app: { name: string; team: string; code_url: string }) => `0x${string}`) {
  const { rows: fresh } = await db.query<{ id: string; name: string; team: string; code_url: string }>(
    "SELECT id::text, name, team, code_url FROM apps WHERE NOT on_chain ORDER BY id",
  );
  for (const a of fresh) {
    await log.registerApp(BigInt(a.id), info(a));
    await db.query("UPDATE apps SET on_chain = true WHERE id = $1", [a.id]);
  }
  const { rows: changed } = await db.query<{ id: string; paused: boolean }>(
    "SELECT id::text, paused FROM apps WHERE on_chain AND paused <> chain_paused ORDER BY id",
  );
  for (const a of changed) {
    await log.setPaused(BigInt(a.id), a.paused);
    await db.query("UPDATE apps SET chain_paused = $2 WHERE id = $1", [a.id, a.paused]);
  }
}

/** Writes every closed batch that isn't on-chain yet, oldest first. Stops at the first failure. */
export async function writePending(db: Db, log: LogWriter): Promise<number> {
  const { rows } = await db.query<{ id: number }>("SELECT id FROM batches WHERE tx_hash IS NULL ORDER BY id");
  let done = 0;
  for (const { id } of rows) {
    const { txHash, chainBatch } = await log.writeBatch(await loadBatch(db, id));
    if (chainBatch !== BigInt(id)) throw new Error(`batch ${id} landed as number ${chainBatch} on-chain: the log and the database disagree`);
    await db.query("UPDATE batches SET tx_hash = $2 WHERE id = $1", [id, txHash]);
    done++;
  }
  return done;
}
