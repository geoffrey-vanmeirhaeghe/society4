// Batching: all entries of a time window become one Merkle tree. Only its root goes on-chain.
// The leaf format matches ContributionLog.leaf() in the contracts:
//   keccak256(bytes.concat(keccak256(abi.encode(circle, helper, helped, request, details))))
// which is exactly OpenZeppelin's StandardMerkleTree leaf for these types.
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import type { Db } from "./db.js";

export const LEAF_TYPES = ["uint256", "uint256", "uint256", "bytes32", "bytes32"];
type Leaf = [string, string, string, string, string];

export interface Batch {
  id: number;
  root: `0x${string}`;
  windowStart: Date;
  windowEnd: Date;
  entryCount: number;
}

/**
 * Puts every unbatched entry created before `windowEnd` into a new batch.
 * The window starts where the previous batch ended, so windows never overlap.
 * Returns undefined when there is nothing to batch.
 */
export async function buildBatch(db: Db, windowEnd: Date): Promise<Batch | undefined> {
  return db.transaction(async (db) => {
    const { rows: prev } = await db.query<{ window_end: Date }>(
      `SELECT window_end FROM batches ORDER BY id DESC LIMIT 1`,
    );
    const { rows } = await db.query<{
      id: number;
      circle_id: string;
      helper_id: string;
      helped_id: string;
      request_hash: string;
      details_hash: string;
      created_at: Date;
    }>(
      `SELECT id, circle_id, helper_id, helped_id, request_hash, details_hash, created_at FROM entries
       WHERE batch_id IS NULL AND created_at < $1 ORDER BY id FOR UPDATE`,
      [windowEnd],
    );
    if (rows.length === 0) return undefined;

    const windowStart = prev[0] ? new Date(prev[0].window_end) : new Date(rows[0].created_at);
    const values: Leaf[] = rows.map((r) => [r.circle_id, r.helper_id, r.helped_id, r.request_hash, r.details_hash]);
    const tree = StandardMerkleTree.of(values, LEAF_TYPES);

    const { rows: inserted } = await db.query<{ id: number }>(
      `INSERT INTO batches (window_start, window_end, root, entry_count, tree)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [windowStart, windowEnd, tree.root, rows.length, JSON.stringify(tree.dump())],
    );
    const batchId = inserted[0].id;
    for (let i = 0; i < rows.length; i++) {
      await db.query(`UPDATE entries SET batch_id = $1, leaf_index = $2 WHERE id = $3`, [batchId, i, rows[i].id]);
    }
    return { id: batchId, root: tree.root as `0x${string}`, windowStart, windowEnd, entryCount: rows.length };
  });
}

/** The Merkle proof that shows an entry is part of its batch. */
export async function proofFor(db: Db, entryId: number): Promise<{ root: string; proof: string[] } | undefined> {
  const { rows } = await db.query<{ leaf_index: number | null; root: string; tree: unknown }>(
    `SELECT e.leaf_index, b.root, b.tree FROM entries e JOIN batches b ON b.id = e.batch_id WHERE e.id = $1`,
    [entryId],
  );
  const row = rows[0];
  if (!row || row.leaf_index === null) return undefined;
  const dump = typeof row.tree === "string" ? JSON.parse(row.tree) : row.tree;
  const tree = StandardMerkleTree.load<Leaf>(dump);
  return { root: row.root, proof: tree.getProof(row.leaf_index) };
}
