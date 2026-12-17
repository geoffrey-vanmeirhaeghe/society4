// Contribution entries: "in this circle, this person helped that person".
// The details (what, when, how long) are encrypted in the database. Only a salted
// fingerprint of them ever leaves the server, so nobody can guess the details from the chain.
import { randomBytes } from "node:crypto";
import { keccak256, toHex } from "viem";
import { decrypt, encrypt } from "./crypto.js";
import type { Db } from "./db.js";

export interface NewEntry {
  circle: bigint;
  helper: bigint;
  helped: bigint;
  /** Fingerprint of the request this help answers. */
  request: `0x${string}`;
  details: Record<string, unknown>;
}

export interface StoredEntry {
  id: number;
  circle: bigint;
  helper: bigint;
  helped: bigint;
  request: `0x${string}`;
  details: Record<string, unknown>;
  detailsHash: `0x${string}`;
  batchId: number | null;
}

interface Sealed {
  salt: string;
  details: Record<string, unknown>;
}

/** Fingerprint of the details: keccak256(salt ‖ JSON). The salt is random per entry. */
export function detailsHash(salt: string, details: Record<string, unknown>): `0x${string}` {
  return keccak256(toHex(salt + JSON.stringify(details)));
}

export async function addEntry(db: Db, key: Buffer, entry: NewEntry): Promise<StoredEntry> {
  if (entry.helper === entry.helped) throw new Error("helper and helped must be different people");
  const salt = randomBytes(16).toString("hex");
  const hash = detailsHash(salt, entry.details);
  const sealed: Sealed = { salt, details: entry.details };
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO entries (circle_id, helper_id, helped_id, request_hash, details_enc, details_hash)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [
      entry.circle.toString(),
      entry.helper.toString(),
      entry.helped.toString(),
      entry.request,
      encrypt(key, JSON.stringify(sealed)),
      hash,
    ],
  );
  return { id: rows[0].id, ...entry, detailsHash: hash, batchId: null };
}

interface EntryRow {
  id: number;
  circle_id: string;
  helper_id: string;
  helped_id: string;
  request_hash: string;
  details_enc: string;
  details_hash: string;
  batch_id: number | null;
}

export async function getEntry(db: Db, key: Buffer, id: number): Promise<StoredEntry | undefined> {
  const { rows } = await db.query<EntryRow>(`SELECT * FROM entries WHERE id = $1`, [id]);
  const row = rows[0];
  if (!row) return undefined;
  const sealed = JSON.parse(decrypt(key, row.details_enc)) as Sealed;
  return {
    id: row.id,
    circle: BigInt(row.circle_id),
    helper: BigInt(row.helper_id),
    helped: BigInt(row.helped_id),
    request: row.request_hash as `0x${string}`,
    details: sealed.details,
    detailsHash: row.details_hash as `0x${string}`,
    batchId: row.batch_id,
  };
}
