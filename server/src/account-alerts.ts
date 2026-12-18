// SPDX-License-Identifier: EUPL-1.2
// Account alerts (backbone only). Watches the Identity contract and every hidden wallet, and alerts the owner of an account,
// by push and email, whenever something starts to change who controls it. Every such change waits
// (48 hours to 14 days) and can be cancelled from the app, so these alerts are what makes the wait
// worth anything.
//
// Alerts go out when it matters, not on every request: a recovery request alone proves nothing
// (anyone can make one), so the alert comes with the first approval by a named approver, or when
// a plugin approves. That keeps the alert rare, so people take it seriously.
import { parseAbi, parseAbiItem, type Address, type PublicClient } from "viem";
import type { Db } from "./db.js";
import { notify, type Topic } from "./notifications.js";

export const identityEventsAbi = parseAbi([
  "struct Person { address key; bool member; uint64 joinedAt; uint8 vouches; }",
  "function person(uint256 id) view returns (Person)",
  "event RecoveryApproved(uint256 indexed id, address newKey, uint256 indexed approver, uint8 approvals)",
  "event RecoveryReady(uint256 indexed id, address newKey, uint64 readyAt, address plugin)",
  "event BackupRecoveryStarted(uint256 indexed id, address newKey, uint64 readyAt)",
  "event KeyChangeRequested(uint256 indexed id, address newKey, uint64 readyAt)",
  "event BackupKeySet(uint256 indexed id, address backupKey)",
  "event ApproversChangeRequested(uint256 indexed id, uint64 readyAt)",
  "event ApproversSet(uint256 indexed id, uint256[] approvers)",
  "event KeyChanged(uint256 indexed id, address oldKey, address newKey)",
  "event FraudDeclared(uint256 indexed recoveryId, uint256 indexed id)",
]);

/** A hidden wallet asked to move to a new passkey (it waits 48 hours, and the old passkey can cancel). */
const passkeyChangeRequested = parseAbiItem("event PasskeyChangeRequested(bytes32 qx, bytes32 qy, uint64 readyAt)");

const CURSOR = "account-alerts";
const STEP = 5_000n;
const ZERO = "0x0000000000000000000000000000000000000000";

interface Log {
  eventName: string;
  args: Record<string, unknown>;
  blockNumber: bigint;
}

/** Which alert an event means, and whose wallet to alert. Undefined = no alert. */
async function alertFor(l: Log, keyAt: (id: bigint, block: bigint) => Promise<Address>): Promise<[Topic, Address] | undefined> {
  const a = l.args;
  switch (l.eventName) {
    case "RecoveryApproved":
      return Number(a.approvals) === 1 ? ["recovery.started", await keyAt(a.id as bigint, l.blockNumber)] : undefined;
    case "RecoveryReady":
      return a.plugin !== ZERO ? ["recovery.started", await keyAt(a.id as bigint, l.blockNumber)] : undefined;
    case "BackupRecoveryStarted":
    case "KeyChangeRequested":
      return ["recovery.started", await keyAt(a.id as bigint, l.blockNumber)];
    case "BackupKeySet":
    case "ApproversChangeRequested":
    case "ApproversSet": // a first list counts at once, so say so (a change was already announced; once more is fine)
      return ["account.changed", await keyAt(a.id as bigint, l.blockNumber)];
    case "KeyChanged":
      return ["recovery.completed", a.oldKey as Address];
    case "FraudDeclared":
      return ["fraud.ruling", await keyAt(a.id as bigint, l.blockNumber)];
  }
  return undefined;
}

/**
 * Reads new Identity events and queues the alerts. The first run starts at the current block
 * (no alerts about the past). Returns how many alerts were queued.
 */
export async function checkAccounts(db: Db, client: PublicClient, identity: Address): Promise<number> {
  const latest = await client.getBlockNumber({ cacheTime: 0 });
  const { rows } = await db.query<{ block: string }>("SELECT block FROM chain_cursors WHERE name = $1", [CURSOR]);
  if (!rows[0]) {
    await db.query("INSERT INTO chain_cursors (name, block) VALUES ($1, $2)", [CURSOR, latest.toString()]);
    return 0;
  }
  const from = BigInt(rows[0].block) + 1n;
  if (from > latest) return 0;
  const to = from + STEP - 1n < latest ? from + STEP - 1n : latest;

  const logs = (await client.getContractEvents({ address: identity, abi: identityEventsAbi, fromBlock: from, toBlock: to })) as unknown as Log[];
  const keyAt = async (id: bigint, block: bigint) =>
    ((await client.readContract({ address: identity, abi: identityEventsAbi, functionName: "person", args: [id], blockNumber: block })) as { key: Address }).key;

  // Passkey moves in any wallet. Only wallets we know as someone's account match a person below.
  const walletLogs = await client.getLogs({ event: passkeyChangeRequested, fromBlock: from, toBlock: to });
  const alerts: ([Topic, Address] | undefined)[] = [];
  for (const l of logs) alerts.push(await alertFor(l, keyAt));
  for (const l of walletLogs) alerts.push(["recovery.started", l.address]);

  let queued = 0;
  for (const alert of alerts) {
    if (!alert) continue;
    const [topic, wallet] = alert;
    const { rows: people } = await db.query<{ person_id: string }>("SELECT person_id FROM people WHERE lower(wallet) = $1", [wallet.toLowerCase()]);
    for (const p of people) {
      await notify(db, p.person_id, topic);
      queued++;
    }
  }
  await db.query("UPDATE chain_cursors SET block = $2 WHERE name = $1", [CURSOR, to.toString()]);
  return queued;
}
