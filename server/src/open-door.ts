// SPDX-License-Identifier: EUPL-1.2
// The open door (decided 21 Dec 2026): anyone can join, and a lost passkey is recovered by email.
//
// No contract changes: the backbone's own key is an identity plugin in the Identity contract.
//   - Joining: once a person's hidden wallet exists, the backbone admits it (`admitByPlugin`).
//     Vouching stays in the contract as an option for apps that want it.
//   - Email recovery: the login's email link lets someone make a new passkey. Its wallet asks to
//     recover the person (`requestRecovery`, signed by the new passkey, relayed like any action).
//     If that new wallet belongs to a passkey of the same login account, the backbone approves
//     (`approveRecoveryByPlugin`). The contract then waits 14 days, the owner is alerted
//     (account-alerts.ts), and their old key can cancel. After the wait, the backbone completes it.
//     Backup keys, named approvers and the core team stay available as other ways back in.
//
// The plugin only works once the admin switched it on (`setPlugin`, then a 7-day public wait). The
// backbone switches it on itself (`activatePlugin`) as soon as the wait is over.
import { getAddress, parseAbi, parseEventLogs, type Address, type Hex } from "viem";
import type { ChainClient } from "./chain.js";
import { passkeyFactoryAbi } from "./chain.js";
import type { Db } from "./db.js";
import { notify } from "./notifications.js";

export const openDoorAbi = parseAbi([
  "struct Person { address key; bool member; uint64 joinedAt; uint8 vouches; }",
  "function isPlugin(address) view returns (bool)",
  "function pluginReadyAt(address) view returns (uint64)",
  "function activatePlugin(address plugin)",
  "function idOf(address key) view returns (uint256)",
  "function person(uint256 id) view returns (Person)",
  "function admitByPlugin(address key) returns (uint256)",
  "function approveRecoveryByPlugin(uint256 id, address newKey)",
  "function completeRecovery(uint256 id, address newKey) returns (uint256)",
  "function recoveryRequest(uint256 id, address newKey) view returns (bool requested, uint64 readyAt, uint256[] approvers)",
  "event RecoveryRequested(uint256 indexed id, address newKey)",
  "event RecoveryReady(uint256 indexed id, address newKey, uint64 readyAt, address plugin)",
]);

const CURSOR = "open-door";
const STEP = 5_000n;

/** What the open door needs from the chain. ChainClient provides it (see `chainDoor`). */
export interface Door {
  self: Address;
  read<T>(functionName: string, args: unknown[]): Promise<T>;
  write(functionName: string, args: unknown[]): Promise<{ logs: unknown[] }>;
  walletOf(qx: Hex, qy: Hex): Promise<Address>;
  latestBlock(): Promise<bigint>;
  recoveryRequests(from: bigint, to: bigint): Promise<{ id: bigint; newKey: Address }[]>;
  now(): Promise<number>;
}

export function chainDoor(chain: ChainClient): Door {
  const identity = chain.config.identity;
  if (!identity) throw new Error("S4_IDENTITY is needed for the open door");
  return {
    self: chain.wallet.account!.address,
    read: (functionName, args) => chain.public.readContract({ address: identity, abi: openDoorAbi, functionName, args } as never) as never,
    async write(functionName, args) {
      const hash = await chain.wallet.writeContract({ address: identity, abi: openDoorAbi, functionName, args } as never);
      const receipt = await chain.public.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error(`transaction ${hash} failed`);
      return receipt;
    },
    walletOf: (qx, qy) =>
      chain.public.readContract({ address: chain.config.passkeyFactory, abi: passkeyFactoryAbi, functionName: "addressOf", args: [qx, qy] }),
    latestBlock: () => chain.public.getBlockNumber({ cacheTime: 0 }),
    async recoveryRequests(fromBlock, toBlock) {
      const logs = await chain.public.getContractEvents({ address: identity, abi: openDoorAbi, eventName: "RecoveryRequested", fromBlock, toBlock });
      return logs.map((l) => ({ id: (l.args as { id: bigint }).id, newKey: (l.args as { newKey: Address }).newKey }));
    },
    async now() {
      return Number((await chain.public.getBlock()).timestamp);
    },
  };
}

/** Switches the backbone's plugin on once the admin proposed it and the 7-day wait is over. */
export async function activateIfReady(door: Door): Promise<boolean> {
  if (await door.read<boolean>("isPlugin", [door.self])) return true;
  const readyAt = Number(await door.read<bigint>("pluginReadyAt", [door.self]));
  if (readyAt === 0 || (await door.now()) < readyAt) return false;
  await door.write("activatePlugin", [door.self]);
  return true;
}

/** Admits everyone whose wallet exists and who isn't a member yet. Returns how many were admitted. */
export async function admitPending(db: Db, door: Door, log: { warn?: (m: string) => void } = console): Promise<number> {
  const { rows } = await db.query<{ person_id: string; wallet: Address }>(
    "SELECT person_id, wallet FROM people WHERE wallet IS NOT NULL AND NOT admitted ORDER BY created_at LIMIT 50",
  );
  let admitted = 0;
  for (const row of rows) {
    try {
      const id = await door.read<bigint>("idOf", [row.wallet]);
      const member = id !== 0n && (await door.read<{ member: boolean }>("person", [id])).member;
      if (!member) {
        await door.write("admitByPlugin", [row.wallet]);
        admitted++;
      }
      await db.query("UPDATE people SET admitted = true WHERE person_id = $1", [row.person_id]);
    } catch (err) {
      log.warn?.(`${row.person_id} not admitted yet: ${(err as Error).message}`);
    }
  }
  return admitted;
}

/**
 * Reads new recovery requests and approves those onto a passkey of the same login account.
 * Anything else (a stranger's wallet, a person we don't know) is left alone: other ways of recovery
 * (backup key, approvers, core team) still work for it.
 */
export async function approveEmailRecoveries(db: Db, door: Door): Promise<number> {
  const latest = await door.latestBlock();
  const { rows } = await db.query<{ block: string }>("SELECT block FROM chain_cursors WHERE name = $1", [CURSOR]);
  if (!rows[0]) {
    await db.query("INSERT INTO chain_cursors (name, block) VALUES ($1, $2)", [CURSOR, latest.toString()]);
    return 0;
  }
  const from = BigInt(rows[0].block) + 1n;
  if (from > latest) return 0;
  const to = from + STEP - 1n < latest ? from + STEP - 1n : latest;

  let approved = 0;
  for (const { id, newKey } of await door.recoveryRequests(from, to)) {
    const oldKey = (await door.read<{ key: Address }>("person", [id])).key;
    const { rows: owner } = await db.query<{ person_id: string }>("SELECT person_id FROM people WHERE lower(wallet) = $1", [oldKey.toLowerCase()]);
    if (!owner[0]) continue;
    const loginId = owner[0].person_id;
    const { rows: keys } = await db.query<{ qx: Hex; qy: Hex }>("SELECT qx, qy FROM passkeys WHERE person_id = $1", [loginId]);
    const wallets = await Promise.all(keys.map((k) => door.walletOf(k.qx, k.qy)));
    if (!wallets.some((w) => w.toLowerCase() === newKey.toLowerCase())) continue;
    const [, readyAtNow] = await door.read<[boolean, bigint, bigint[]]>("recoveryRequest", [id, newKey]);
    let readyAt = Number(readyAtNow);
    if (readyAt === 0) {
      const receipt = await door.write("approveRecoveryByPlugin", [id, newKey]);
      const [ready] = parseEventLogs({ abi: openDoorAbi, logs: receipt.logs as never, eventName: "RecoveryReady" });
      readyAt = Number(ready?.args.readyAt ?? 0n);
      approved++;
    }
    await db.query(
      `INSERT INTO email_recoveries (person, new_key, login_id, ready_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (person, new_key) DO UPDATE SET ready_at = EXCLUDED.ready_at, state = 'waiting'`,
      [id.toString(), newKey.toLowerCase(), loginId, new Date(readyAt * 1000)],
    );
  }
  await db.query("UPDATE chain_cursors SET block = $2 WHERE name = $1", [CURSOR, to.toString()]);
  return approved;
}

/** Completes approved email recoveries whose 14 days are over. A cancelled one is marked so. */
export async function completeDue(db: Db, door: Door): Promise<number> {
  const now = await door.now();
  const { rows } = await db.query<{ person: string; new_key: Address; login_id: string }>(
    "SELECT person::text, new_key, login_id FROM email_recoveries WHERE state = 'waiting' AND ready_at <= $1",
    [new Date(now * 1000)],
  );
  let done = 0;
  for (const r of rows) {
    const id = BigInt(r.person);
    const [, readyAt] = await door.read<[boolean, bigint, bigint[]]>("recoveryRequest", [id, r.new_key]);
    if (readyAt === 0n) {
      // The owner's old key cancelled it (or another way of recovery came first).
      await db.query("UPDATE email_recoveries SET state = 'cancelled' WHERE person = $1 AND new_key = $2", [r.person, r.new_key]);
      continue;
    }
    await door.write("completeRecovery", [id, r.new_key]);
    await db.transaction(async (tx) => {
      await tx.query("UPDATE email_recoveries SET state = 'done' WHERE person = $1 AND new_key = $2", [r.person, r.new_key]);
      // The person's account now acts with the new wallet; the login profile is updated next round.
      await tx.query("UPDATE people SET wallet = $2, login_synced = false WHERE person_id = $1", [r.login_id, getAddress(r.new_key)]);
      await notify(tx, r.login_id, "recovery.completed");
    });
    done++;
  }
  return done;
}

/** One round of the open door. Quiet until the plugin is switched on. */
export async function openDoorRound(db: Db, door: Door, log: { warn?: (m: string) => void } = console) {
  if (!(await activateIfReady(door))) return { active: false, admitted: 0, approved: 0, completed: 0 };
  const admitted = await admitPending(db, door, log);
  const approved = await approveEmailRecoveries(db, door);
  const completed = await completeDue(db, door);
  return { active: true, admitted, approved, completed };
}
