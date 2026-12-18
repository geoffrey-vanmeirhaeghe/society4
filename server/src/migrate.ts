// SPDX-License-Identifier: EUPL-1.2
// Moving the backbone from one network to another (Chiado test network -> Gnosis, or a Chiado reset).
//
//   snapshot  read everything from the old network into one JSON file (public data only)
//   replay    copy that snapshot into a fresh deployment that still has importing open, then close it
//   verify    read the new network the same way and check it matches the snapshot exactly
//
// Anyone can run `snapshot` on both networks and compare: the move is public and checkable.
// See contracts/MIGRATION.md for the full checklist.
import { readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, createWalletClient, http, parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";

export const migrationAbi = parseAbi([
  // Identity
  "struct Person { address key; bool member; uint64 joinedAt; uint8 vouches; }",
  "function personCount() view returns (uint256)",
  "function person(uint256 id) view returns (Person)",
  "function backupKeyOf(uint256 id) view returns (address)",
  "function approversOf(uint256 id) view returns (uint256[])",
  "function importApprovers(uint256 id, uint256[] ids)",
  "function frozen(uint256 id) view returns (bool)",
  "function revoked(uint256 id) view returns (bool)",
  "function hasVouched(uint256 vouchee, uint256 voucher) view returns (bool)",
  "function isPlugin(address plugin) view returns (bool)",
  "function foundingOpen() view returns (bool)",
  "function importPerson(Person p, address backupKey, bool isFrozen, bool isRevoked) returns (uint256)",
  "function importVouch(uint256 vouchee, uint256 voucher)",
  "function setPlugin(address plugin, bool allowed)",
  "function closeFounding()",
  "event Vouched(uint256 indexed vouchee, uint256 indexed voucher)",
  "event PluginSet(address indexed plugin, bool allowed)",
  // Circles
  "struct Circle { bytes32 agreement; uint32 memberCount; uint64 createdAt; uint256 creator; }",
  "function circleCount() view returns (uint256)",
  "function circleInfo(uint256 circle) view returns (Circle)",
  "function importCircle(bytes32 agreement, uint64 createdAt, uint256 creator) returns (uint256)",
  "function joinRule(uint256 circle) view returns (uint8)",
  "function importJoinRule(uint256 circle, uint8 rule)",
  "function maxGuestTime(uint256 circle) view returns (uint64)",
  "function importGuestTime(uint256 circle, uint64 maxStay)",
  "function importJoin(uint256 circle, uint256 person)",
  "function importLeave(uint256 circle, uint256 person)",
  "event Joined(uint256 indexed circle, uint256 indexed person)",
  "event Left(uint256 indexed circle, uint256 indexed person)",
  // RequestLog
  "struct RequestBatch { bytes32 root; uint64 windowStart; uint64 windowEnd; uint64 anchoredAt; uint32 leaves; }",
  "function batchCount() view returns (uint256)",
  "function importBatch(RequestBatch b) returns (uint256)",
  // ContributionLog
  "struct App { uint256 owner; address server; uint32 conversationThreshold; uint64 lastWindowEnd; }",
  "struct Batch { uint256 app; bytes32 root; uint64 windowStart; uint64 windowEnd; uint64 anchoredAt; uint32 entries; }",
  "function appCount() view returns (uint256)",
  "function appInfo(uint256 id) view returns (App)",
  "function objectionReason(bytes32 entry) view returns (bytes32)",
  "function importApp(App a) returns (uint256)",
  "function appStatus(uint256 app) view returns (uint8)",
  "function importAppStatus(uint256 app, uint8 status)",
  "function importObjection(uint256 batch, bytes32 entry, uint256 circle, uint256 helper, bytes32 reason)",
  "event Objected(uint256 indexed batch, bytes32 indexed entry, uint256 indexed helper, uint256 circle, bytes32 reason)",
  "event ObjectionSettled(uint256 indexed batch, bytes32 indexed entry, bytes32 outcome, bool counts)",
  "function rejectedBy(bytes32 entry) view returns (bytes32)",
  "function importRejection(bytes32 entry, bytes32 outcome)",
  // all four
  "function importOpen() view returns (bool)",
  "function closeImport()",
]);
// batchInfo returns a different struct in each log, so it gets its own ABIs.
const requestBatchAbi = parseAbi([
  "struct RequestBatch { bytes32 root; uint64 windowStart; uint64 windowEnd; uint64 anchoredAt; uint32 leaves; }",
  "function batchInfo(uint256 id) view returns (RequestBatch)",
]);
const entryBatchAbi = parseAbi([
  "struct Batch { uint256 app; bytes32 root; uint64 windowStart; uint64 windowEnd; uint64 anchoredAt; uint32 entries; }",
  "function batchInfo(uint256 id) view returns (Batch)",
  "function batchCount() view returns (uint256)",
  "function importBatch(Batch b) returns (uint256)",
]);

export interface Contracts {
  identity: Address;
  circles: Address;
  requestLog: Address;
  contributionLog: Address;
}

/** Everything public the backbone knows, as plain JSON (numbers as strings). */
export interface Snapshot {
  version: 1;
  chainId: number;
  block: string;
  foundingOpen: boolean;
  people: { key: Address; member: boolean; joinedAt: string; vouches: number; backupKey: Address; frozen: boolean; revoked: boolean; approvers?: string[] }[];
  vouches: [string, string][]; // [vouchee, voucher]
  plugins: Address[];
  circles: { agreement: Hex; createdAt: string; creator: string; joinRule?: number; guestTime?: string }[];
  circleHistory: ["join" | "leave", string, string][]; // in the order it happened: [what, circle, person]
  requestBatches: { root: Hex; windowStart: string; windowEnd: string; anchoredAt: string; leaves: number }[];
  apps: { owner: string; server: Address; conversationThreshold: number; lastWindowEnd: string; status?: number }[];
  batches: { app: string; root: Hex; windowStart: string; windowEnd: string; anchoredAt: string; entries: number }[];
  objections: { batch: string; entry: Hex; circle: string; helper: string; reason: Hex }[];
  /** Entries a circle conversation decided don't count: [entry key, outcome]. */
  rejections?: [Hex, Hex][];
}

const s = (v: bigint | number) => v.toString();
const sortLogs = <T extends { blockNumber: bigint | null; logIndex: number | null }>(logs: T[]) =>
  logs.sort((a, b) => Number((a.blockNumber ?? 0n) - (b.blockNumber ?? 0n)) || (a.logIndex ?? 0) - (b.logIndex ?? 0));

async function logs(client: PublicClient, address: Address, eventName: string, fromBlock: bigint, toBlock: bigint, step = 10_000n) {
  const out: unknown[] = [];
  for (let start = fromBlock; start <= toBlock; start += step) {
    const end = start + step - 1n > toBlock ? toBlock : start + step - 1n;
    out.push(...(await client.getContractEvents({ address, abi: migrationAbi, eventName: eventName as never, fromBlock: start, toBlock: end })));
  }
  return sortLogs(out as never[]) as { args: Record<string, never>; blockNumber: bigint; logIndex: number }[];
}

/** Reads the whole backbone from a network. `fromBlock` is the block the contracts were deployed in. */
export async function snapshot(client: PublicClient, c: Contracts, fromBlock = 0n): Promise<Snapshot> {
  const block = await client.getBlockNumber({ cacheTime: 0 });
  const read = <T>(address: Address, functionName: string, args: unknown[] = [], abi: readonly unknown[] = migrationAbi) =>
    client.readContract({ address, abi, functionName, args, blockNumber: block } as never) as Promise<T>;
  const count = async (address: Address, fn: string) => Number(await read<bigint>(address, fn));

  const people: Snapshot["people"] = [];
  for (let i = 1; i <= (await count(c.identity, "personCount")); i++) {
    const p = await read<{ key: Address; member: boolean; joinedAt: bigint; vouches: number }>(c.identity, "person", [BigInt(i)]);
    people.push({
      key: p.key,
      member: p.member,
      joinedAt: s(p.joinedAt),
      vouches: p.vouches,
      backupKey: await read<Address>(c.identity, "backupKeyOf", [BigInt(i)]),
      frozen: await read<boolean>(c.identity, "frozen", [BigInt(i)]),
      revoked: await read<boolean>(c.identity, "revoked", [BigInt(i)]),
      approvers: (await read<bigint[]>(c.identity, "approversOf", [BigInt(i)])).map(s),
    });
  }

  const vouches = new Map<string, [string, string]>();
  for (const l of await logs(client, c.identity, "Vouched", fromBlock, block)) {
    const pair: [string, string] = [s(l.args.vouchee), s(l.args.voucher)];
    vouches.set(pair.join(":"), pair);
  }
  const plugins = new Set<Address>();
  for (const l of await logs(client, c.identity, "PluginSet", fromBlock, block)) plugins.add(l.args.plugin);

  const circles: Snapshot["circles"] = [];
  for (let i = 1; i <= (await count(c.circles, "circleCount")); i++) {
    const info = await read<{ agreement: Hex; createdAt: bigint; creator: bigint }>(c.circles, "circleInfo", [BigInt(i)]);
    circles.push({
      agreement: info.agreement,
      createdAt: s(info.createdAt),
      creator: s(info.creator),
      joinRule: await read<number>(c.circles, "joinRule", [BigInt(i)]),
      guestTime: String(await read<bigint>(c.circles, "maxGuestTime", [BigInt(i)])),
    });
  }
  const joins = await logs(client, c.circles, "Joined", fromBlock, block);
  const leaves = await logs(client, c.circles, "Left", fromBlock, block);
  const circleHistory = sortLogs([
    ...joins.map((l) => ({ ...l, what: "join" as const })),
    ...leaves.map((l) => ({ ...l, what: "leave" as const })),
  ]).map((l) => [l.what, s(l.args.circle), s(l.args.person)] as ["join" | "leave", string, string]);

  const requestBatches: Snapshot["requestBatches"] = [];
  for (let i = 1; i <= (await count(c.requestLog, "batchCount")); i++) {
    const b = await read<{ root: Hex; windowStart: bigint; windowEnd: bigint; anchoredAt: bigint; leaves: number }>(c.requestLog, "batchInfo", [BigInt(i)], requestBatchAbi);
    requestBatches.push({ root: b.root, windowStart: s(b.windowStart), windowEnd: s(b.windowEnd), anchoredAt: s(b.anchoredAt), leaves: b.leaves });
  }

  const apps: Snapshot["apps"] = [];
  for (let i = 1; i <= (await count(c.contributionLog, "appCount")); i++) {
    const a = await read<{ owner: bigint; server: Address; conversationThreshold: number; lastWindowEnd: bigint }>(c.contributionLog, "appInfo", [BigInt(i)]);
    apps.push({
      owner: s(a.owner),
      server: a.server,
      conversationThreshold: a.conversationThreshold,
      lastWindowEnd: s(a.lastWindowEnd),
      status: await read<number>(c.contributionLog, "appStatus", [BigInt(i)]),
    });
  }
  const batches: Snapshot["batches"] = [];
  const batchCount = Number(await read<bigint>(c.contributionLog, "batchCount", [], entryBatchAbi));
  for (let i = 1; i <= batchCount; i++) {
    const b = await read<{ app: bigint; root: Hex; windowStart: bigint; windowEnd: bigint; anchoredAt: bigint; entries: number }>(c.contributionLog, "batchInfo", [BigInt(i)], entryBatchAbi);
    batches.push({ app: s(b.app), root: b.root, windowStart: s(b.windowStart), windowEnd: s(b.windowEnd), anchoredAt: s(b.anchoredAt), entries: b.entries });
  }
  // Only objections still standing now (withdrawn ones are gone on-chain too).
  const objections: Snapshot["objections"] = [];
  const seen = new Set<string>();
  for (const l of await logs(client, c.contributionLog, "Objected", fromBlock, block)) {
    const entry = l.args.entry as Hex;
    if (seen.has(entry)) continue;
    seen.add(entry);
    const reason = await read<Hex>(c.contributionLog, "objectionReason", [entry]);
    if (BigInt(reason) !== 0n) objections.push({ batch: s(l.args.batch), entry, circle: s(l.args.circle), helper: s(l.args.helper), reason });
  }
  const rejections: [Hex, Hex][] = [];
  for (const l of await logs(client, c.contributionLog, "ObjectionSettled", fromBlock, block)) {
    const entry = l.args.entry as Hex;
    const outcome = await read<Hex>(c.contributionLog, "rejectedBy", [entry]);
    if (BigInt(outcome) !== 0n && !rejections.some(([e]) => e === entry)) rejections.push([entry, outcome]);
  }

  const pluginList: Address[] = [];
  for (const p of plugins) if (await read<boolean>(c.identity, "isPlugin", [p])) pluginList.push(p);
  const vouchList: [string, string][] = [];
  for (const [vouchee, voucher] of vouches.values()) {
    if (await read<boolean>(c.identity, "hasVouched", [BigInt(vouchee), BigInt(voucher)])) vouchList.push([vouchee, voucher]);
  }

  return {
    version: 1,
    chainId: await client.getChainId(),
    block: s(block),
    foundingOpen: await read<boolean>(c.identity, "foundingOpen"),
    people,
    vouches: vouchList,
    plugins: pluginList.sort(),
    circles,
    circleHistory,
    requestBatches,
    apps,
    batches,
    objections,
    rejections,
  };
}

/**
 * Copies a snapshot into a fresh deployment (deployed with KEEP_IMPORT_OPEN=true), then closes importing.
 * Safe to run again after a failure: whatever is already there is skipped.
 */
export async function replay(
  client: PublicClient,
  send: (address: Address, functionName: string, args: unknown[], abi?: readonly unknown[]) => Promise<void>,
  c: Contracts,
  snap: Snapshot,
  log: (m: string) => void = () => {},
) {
  const read = <T>(address: Address, functionName: string, args: unknown[] = []) =>
    client.readContract({ address, abi: migrationAbi, functionName, args } as never) as Promise<T>;
  for (const a of [c.identity, c.circles, c.requestLog, c.contributionLog]) {
    if (!(await read<boolean>(a, "importOpen"))) throw new Error(`importing is closed on ${a}: deploy again with KEEP_IMPORT_OPEN=true`);
  }

  const havePeople = Number(await read<bigint>(c.identity, "personCount"));
  for (let i = havePeople; i < snap.people.length; i++) {
    const p = snap.people[i];
    await send(c.identity, "importPerson", [
      { key: p.key, member: p.member, joinedAt: BigInt(p.joinedAt), vouches: p.vouches },
      p.backupKey,
      p.frozen,
      p.revoked,
    ]);
  }
  // Named recovery approvers (a change still waiting is not moved: the person can make it again).
  for (let i = 0; i < snap.people.length; i++) {
    const want = snap.people[i].approvers ?? [];
    if (want.length === 0) continue;
    const have = await read<bigint[]>(c.identity, "approversOf", [BigInt(i + 1)]);
    if (have.length === 0) await send(c.identity, "importApprovers", [BigInt(i + 1), want.map(BigInt)]);
  }
  log(`people: ${snap.people.length}`);
  for (const [vouchee, voucher] of snap.vouches) {
    if (!(await read<boolean>(c.identity, "hasVouched", [BigInt(vouchee), BigInt(voucher)]))) {
      await send(c.identity, "importVouch", [BigInt(vouchee), BigInt(voucher)]);
    }
  }
  for (const plugin of snap.plugins) {
    if (!(await read<boolean>(c.identity, "isPlugin", [plugin]))) await send(c.identity, "setPlugin", [plugin, true]);
  }

  // Circles and their history only replay on a circles contract that has none yet (history is one ordered story).
  if (Number(await read<bigint>(c.circles, "circleCount")) === 0) {
    for (const [i, ci] of snap.circles.entries()) {
      await send(c.circles, "importCircle", [ci.agreement, BigInt(ci.createdAt), BigInt(ci.creator)]);
      if (ci.joinRule) await send(c.circles, "importJoinRule", [BigInt(i + 1), ci.joinRule]);
      if (ci.guestTime && ci.guestTime !== String(90 * 24 * 3600))
        await send(c.circles, "importGuestTime", [BigInt(i + 1), BigInt(ci.guestTime)]);
    }
    for (const [what, circle, person] of snap.circleHistory) {
      await send(c.circles, what === "join" ? "importJoin" : "importLeave", [BigInt(circle), BigInt(person)]);
    }
  }
  log(`circles: ${snap.circles.length}, ${snap.circleHistory.length} joins and leaves`);

  const haveRequestBatches = Number(await read<bigint>(c.requestLog, "batchCount"));
  for (const b of snap.requestBatches.slice(haveRequestBatches)) {
    await send(c.requestLog, "importBatch", [
      { root: b.root, windowStart: BigInt(b.windowStart), windowEnd: BigInt(b.windowEnd), anchoredAt: BigInt(b.anchoredAt), leaves: b.leaves },
    ]);
  }
  const haveApps = Number(await read<bigint>(c.contributionLog, "appCount"));
  for (const [i, a] of snap.apps.entries()) {
    if (i >= haveApps) {
      await send(c.contributionLog, "importApp", [
        { owner: BigInt(a.owner), server: a.server, conversationThreshold: a.conversationThreshold, lastWindowEnd: BigInt(a.lastWindowEnd) },
      ]);
    }
    // Imported apps start active; copy any other status (pending, paused, closed).
    const status = a.status ?? 1;
    if (status !== 1 && (await read<number>(c.contributionLog, "appStatus", [BigInt(i + 1)])) !== status) {
      await send(c.contributionLog, "importAppStatus", [BigInt(i + 1), status]);
    }
  }
  const haveBatches = Number(await client.readContract({ address: c.contributionLog, abi: entryBatchAbi, functionName: "batchCount" }));
  for (const b of snap.batches.slice(haveBatches)) {
    await send(c.contributionLog, "importBatch", [
      { app: BigInt(b.app), root: b.root, windowStart: BigInt(b.windowStart), windowEnd: BigInt(b.windowEnd), anchoredAt: BigInt(b.anchoredAt), entries: b.entries },
    ], entryBatchAbi);
  }
  for (const o of snap.objections) {
    if (BigInt(await read<Hex>(c.contributionLog, "objectionReason", [o.entry])) === 0n) {
      await send(c.contributionLog, "importObjection", [BigInt(o.batch), o.entry, BigInt(o.circle), BigInt(o.helper), o.reason]);
    }
  }
  for (const [entry, outcome] of snap.rejections ?? []) {
    if (BigInt(await read<Hex>(c.contributionLog, "rejectedBy", [entry])) === 0n) {
      await send(c.contributionLog, "importRejection", [entry, outcome]);
    }
  }
  log(`batches: ${snap.requestBatches.length} request, ${snap.batches.length} contribution; objections: ${snap.objections.length}`);

  if (!snap.foundingOpen && (await read<boolean>(c.identity, "foundingOpen"))) await send(c.identity, "closeFounding", []);
  for (const a of [c.identity, c.circles, c.requestLog, c.contributionLog]) await send(a, "closeImport", []);
  log("importing closed for good");
}

/** The parts of two snapshots that must be equal after a move (everything but which network and when). */
export function differences(a: Snapshot, b: Snapshot): string[] {
  const keys = ["foundingOpen", "people", "vouches", "plugins", "circles", "circleHistory", "requestBatches", "apps", "batches", "objections", "rejections"] as const;
  const norm = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "string" && /^0x[0-9a-fA-F]{40}$/.test(x) ? x.toLowerCase() : x));
  const sortVouches = (v: [string, string][]) => [...v].sort((x, y) => x.join(":").localeCompare(y.join(":")));
  return keys.filter((k) =>
    k === "vouches" ? norm(sortVouches(a[k])) !== norm(sortVouches(b[k])) : norm(a[k]) !== norm(b[k]),
  );
}

// ------------------------------------------------------------------ command line

function contractsFrom(file: string): Contracts {
  const d = JSON.parse(readFileSync(file, "utf8"));
  return { identity: d.identity, circles: d.circles, requestLog: d.requestLog, contributionLog: d.contributionLog };
}

async function cli(argv: string[]) {
  const [cmd, ...rest] = argv;
  const opt = (name: string) => {
    const i = rest.indexOf(`--${name}`);
    return i >= 0 ? rest[i + 1] : undefined;
  };
  const need = (name: string) => opt(name) ?? (() => { throw new Error(`--${name} is needed`); })();
  const client = createPublicClient({ transport: http(need("rpc")) }) as PublicClient;
  const contracts = contractsFrom(need("deployment"));

  if (cmd === "snapshot") {
    const snap = await snapshot(client, contracts, BigInt(opt("from-block") ?? 0));
    writeFileSync(need("out"), JSON.stringify(snap, null, 2) + "\n");
    console.log(`snapshot of chain ${snap.chainId} at block ${snap.block}: ${snap.people.length} people, ${snap.circles.length} circles, ${snap.batches.length} batches`);
  } else if (cmd === "replay") {
    const key = process.env.ADMIN_KEY as Hex | undefined;
    if (!key) throw new Error("ADMIN_KEY (the core team key) is needed");
    const wallet = createWalletClient({ account: privateKeyToAccount(key), transport: http(need("rpc")) });
    const chain = { id: await client.getChainId() } as never;
    const send = async (address: Address, functionName: string, args: unknown[], abi: readonly unknown[] = migrationAbi) => {
      const hash = await wallet.writeContract({ address, abi, functionName, args, chain } as never);
      const r = await client.waitForTransactionReceipt({ hash });
      if (r.status !== "success") throw new Error(`${functionName} failed: ${hash}`);
    };
    await replay(client, send, contracts, JSON.parse(readFileSync(need("snapshot"), "utf8")), console.log);
  } else if (cmd === "verify") {
    const expected = JSON.parse(readFileSync(need("snapshot"), "utf8")) as Snapshot;
    const actual = await snapshot(client, contracts, BigInt(opt("from-block") ?? 0));
    const diff = differences(expected, actual);
    if (diff.length) {
      console.error(`NOT the same: ${diff.join(", ")}`);
      process.exit(1);
    }
    console.log("The new network matches the snapshot exactly.");
  } else {
    console.log("usage: migrate snapshot|replay|verify --rpc URL --deployment deployments/<chain>.json [--snapshot file] [--out file] [--from-block n]");
    process.exit(2);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  cli(process.argv.slice(2)).catch((err) => {
    console.error(err.message ?? err);
    process.exit(1);
  });
}
