import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { encodeAbiParameters, keccak256 } from "viem";
import { describe, expect, it } from "vitest";
import { buildBatch, LEAF_TYPES, proofFor } from "../src/batches.js";
import { addEntry } from "../src/entries.js";
import { testDb, testKey } from "./helpers.js";

const REQ = `0x${"aa".repeat(32)}` as const;
const later = () => new Date(Date.now() + 1000);

async function seed(n: number) {
  const db = await testDb();
  const key = testKey();
  const ids: number[] = [];
  for (let i = 0; i < n; i++) {
    ids.push((await addEntry(db, key, { circle: 1n, helper: 2n, helped: 3n + BigInt(i), request: REQ, details: { i } })).id);
  }
  return { db, ids };
}

describe("batches", () => {
  it("puts many entries under one fingerprint", async () => {
    const { db } = await seed(25);
    const batch = await buildBatch(db, later());
    expect(batch?.entryCount).toBe(25);
    expect(batch?.root).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it("proves each entry against its batch", async () => {
    const { db, ids } = await seed(5);
    const batch = await buildBatch(db, later());
    const { rows } = await db.query<{
      circle_id: string;
      helper_id: string;
      helped_id: string;
      request_hash: string;
      details_hash: string;
    }>(
      `SELECT * FROM entries WHERE id = $1`,
      [ids[3]],
    );
    const r = rows[0];
    const p = await proofFor(db, ids[3]);
    expect(p?.root).toBe(batch?.root);
    const ok = StandardMerkleTree.verify(p!.root, LEAF_TYPES, [r.circle_id, r.helper_id, r.helped_id, r.request_hash, r.details_hash], p!.proof);
    expect(ok).toBe(true);
  });

  it("uses the same leaf as the ContributionLog contract", async () => {
    const values = ["7", "2", "3", "0x" + "cd".repeat(32), "0x" + "ab".repeat(32)];
    const tree = StandardMerkleTree.of([values], LEAF_TYPES);
    // ContributionLog.leaf(): keccak256(bytes.concat(keccak256(abi.encode(circle, helper, helped, request, details))))
    const inner = keccak256(
      encodeAbiParameters(
        [{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "bytes32" }, { type: "bytes32" }],
        [7n, 2n, 3n, values[3] as `0x${string}`, values[4] as `0x${string}`],
      ),
    );
    expect(tree.leafHash(values)).toBe(keccak256(inner));
  });

  it("never puts an entry in two batches", async () => {
    const { db } = await seed(3);
    await buildBatch(db, later());
    expect(await buildBatch(db, later())).toBeUndefined();
  });

  it("starts each window where the previous one ended", async () => {
    const { db } = await seed(2);
    const first = await buildBatch(db, later());
    const key = testKey();
    await addEntry(db, key, { circle: 1n, helper: 4n, helped: 5n, request: REQ, details: {} });
    const second = await buildBatch(db, new Date(Date.now() + 2000));
    expect(second?.windowStart.getTime()).toBe(first?.windowEnd.getTime());
  });

  it("leaves entries after the window end for the next batch", async () => {
    const { db } = await seed(2);
    expect(await buildBatch(db, new Date(Date.now() - 60_000))).toBeUndefined();
  });
});
