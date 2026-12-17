// SPDX-License-Identifier: EUPL-1.2
// Batching requests: every "this person asked" of a time window becomes one Merkle tree, and only
// its root goes on-chain (RequestLog.anchor). The leaf format matches RequestLog.leaf():
//   keccak256(bytes.concat(keccak256(abi.encode(circle, asker, request))))
// The contribution log then only counts an entry if the person helped is proven to have asked.
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import type { Db } from "./db.js";

export const REQUEST_LEAF_TYPES = ["uint256", "uint256", "bytes32"];
type Leaf = [string, string, string];

export interface RequestBatch {
  id: number;
  root: `0x${string}`;
  windowStart: Date;
  windowEnd: Date;
  leafCount: number;
}

/** Puts everyone who asked before `windowEnd` and isn't batched yet into a new batch. */
export async function buildRequestBatch(db: Db, windowEnd: Date): Promise<RequestBatch | undefined> {
  return db.transaction(async (db) => {
    const { rows: prev } = await db.query<{ window_end: Date }>(`SELECT window_end FROM request_batches ORDER BY id DESC LIMIT 1`);
    const { rows } = await db.query<{ request_id: string; login_id: string; person_id: string; circle_id: string; fingerprint: string; created_at: Date }>(
      `SELECT a.request_id, a.login_id, a.person_id, r.circle_id, r.fingerprint, a.created_at
         FROM request_askers a JOIN requests r ON r.id = a.request_id
        WHERE a.batch_id IS NULL AND a.created_at < $1
        ORDER BY a.created_at, a.request_id, a.login_id FOR UPDATE OF a`,
      [windowEnd],
    );
    if (rows.length === 0) return undefined;
    const windowStart = prev[0] ? new Date(prev[0].window_end) : new Date(rows[0].created_at);
    const tree = StandardMerkleTree.of<Leaf>(
      rows.map((r) => [String(r.circle_id), String(r.person_id), r.fingerprint]),
      REQUEST_LEAF_TYPES,
    );
    const { rows: inserted } = await db.query<{ id: number }>(
      `INSERT INTO request_batches (window_start, window_end, root, leaf_count, tree) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [windowStart, windowEnd, tree.root, rows.length, JSON.stringify(tree.dump())],
    );
    const batchId = inserted[0].id;
    for (let i = 0; i < rows.length; i++) {
      await db.query(`UPDATE request_askers SET batch_id = $1, leaf_index = $2 WHERE request_id = $3 AND login_id = $4`, [
        batchId,
        i,
        rows[i].request_id,
        rows[i].login_id,
      ]);
    }
    return { id: batchId, root: tree.root as `0x${string}`, windowStart, windowEnd, leafCount: rows.length };
  });
}

/** Where to find proof that `helpedPersonId` asked for the request with this fingerprint (for ContributionLog.status). */
export async function requestProofFor(
  db: Db,
  fingerprint: string,
  helpedPersonId: bigint,
): Promise<{ batch: number; chainBatch: string | null; root: string; proof: string[] } | undefined> {
  const { rows } = await db.query<{ batch_id: number; leaf_index: number; root: string; tree: unknown; chain_batch: string | null }>(
    `SELECT a.batch_id, a.leaf_index, b.root, b.tree, b.chain_batch
       FROM request_askers a JOIN requests r ON r.id = a.request_id JOIN request_batches b ON b.id = a.batch_id
      WHERE r.fingerprint = $1 AND a.person_id = $2`,
    [fingerprint, helpedPersonId.toString()],
  );
  const row = rows[0];
  if (!row) return undefined;
  const dump = typeof row.tree === "string" ? JSON.parse(row.tree) : row.tree;
  const tree = StandardMerkleTree.load<Leaf>(dump as never);
  return { batch: row.batch_id, chainBatch: row.chain_batch === null ? null : String(row.chain_batch), root: row.root, proof: tree.getProof(row.leaf_index) };
}
