// Talking to the chain on people's behalf. The app server holds a small amount of xDAI and
// pays the fees, so people never see crypto. It does two things:
//   1. anchor: put each closed batch's fingerprint on-chain (ContributionLog.anchor)
//   2. relay: submit an action a person signed with their passkey (PasskeyAccount.execute)
import {
  createPublicClient,
  createWalletClient,
  http,
  parseAbi,
  parseEventLogs,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type WalletClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { Db } from "./db.js";

export const contributionLogAbi = parseAbi([
  "function anchor(uint256 app, bytes32 root, uint64 windowStart, uint64 windowEnd, uint32 entries) returns (uint256)",
  "event Anchored(uint256 indexed app, uint256 indexed batch, bytes32 root, uint64 windowStart, uint64 windowEnd, uint32 entries)",
]);

export const requestLogAbi = parseAbi([
  "function anchor(bytes32 root, uint64 windowStart, uint64 windowEnd, uint32 leaves) returns (uint256)",
  "event Anchored(uint256 indexed batch, bytes32 root, uint64 windowStart, uint64 windowEnd, uint32 leaves)",
]);

export const identityAbi = parseAbi([
  "struct Person { address key; bool member; uint64 joinedAt; uint8 vouches; }",
  "function idOf(address key) view returns (uint256)",
  "function person(uint256 id) view returns (Person)",
  "function frozen(uint256 id) view returns (bool)",
]);

export const circlesAbi = parseAbi([
  "function membersOf(uint256 circle) view returns (uint256[])",
  "function isGuest(uint256 circle, uint256 person) view returns (bool)",
]);

export const passkeyAccountAbi = parseAbi([
  "struct WebAuthnAuth { bytes32 r; bytes32 s; uint256 challengeIndex; uint256 typeIndex; bytes authenticatorData; string clientDataJSON; }",
  "function execute(address target, bytes data, uint256 deadline, WebAuthnAuth auth) returns (bytes)",
  "function actionHash(address target, bytes data, uint256 n, uint256 deadline) view returns (bytes32)",
  "function nonce() view returns (uint256)",
]);

export const passkeyFactoryAbi = parseAbi([
  "function create(bytes32 qx, bytes32 qy) returns (address)",
  "function addressOf(bytes32 qx, bytes32 qy) view returns (address)",
]);

export interface WebAuthnAuth {
  r: Hex;
  s: Hex;
  challengeIndex: bigint;
  typeIndex: bigint;
  authenticatorData: Hex;
  clientDataJSON: string;
}

export interface ChainConfig {
  rpcUrl: string;
  chain?: Chain;
  serverKey: Hex; // the app server's own key; pays the fees
  contributionLog: Address;
  passkeyFactory: Address;
  appId: bigint;
  /** Only the backbone runs the shared request service; app servers leave these out. */
  requestLog?: Address;
  identity?: Address;
  circles?: Address;
}

export class ChainClient {
  readonly public: PublicClient;
  readonly wallet: WalletClient;

  constructor(readonly config: ChainConfig) {
    const transport = http(config.rpcUrl);
    this.public = createPublicClient({ chain: config.chain, transport });
    this.wallet = createWalletClient({ chain: config.chain, transport, account: privateKeyToAccount(config.serverKey) });
  }

  private async send(request: Parameters<WalletClient["writeContract"]>[0]) {
    const hash = await this.wallet.writeContract(request);
    const receipt = await this.public.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`transaction ${hash} failed`);
    return receipt;
  }

  /** Creates (or finds) the hidden wallet for a passkey. Returns its address. */
  async createWallet(qx: Hex, qy: Hex): Promise<Address> {
    const address = await this.public.readContract({
      address: this.config.passkeyFactory,
      abi: passkeyFactoryAbi,
      functionName: "addressOf",
      args: [qx, qy],
    });
    const code = await this.public.getCode({ address });
    if (!code || code === "0x") {
      await this.send({
        address: this.config.passkeyFactory,
        abi: passkeyFactoryAbi,
        functionName: "create",
        args: [qx, qy],
      } as never);
    }
    return address;
  }

  /** What the person's passkey must sign for an action (the WebAuthn challenge). */
  async challengeFor(wallet: Address, target: Address, data: Hex, deadline: bigint): Promise<Hex> {
    const n = await this.public.readContract({ address: wallet, abi: passkeyAccountAbi, functionName: "nonce" });
    return this.public.readContract({
      address: wallet,
      abi: passkeyAccountAbi,
      functionName: "actionHash",
      args: [target, data, n, deadline],
    });
  }

  /** Submits an action the person signed with their passkey, and pays its fee. */
  async relay(wallet: Address, target: Address, data: Hex, deadline: bigint, auth: WebAuthnAuth): Promise<Hex> {
    const receipt = await this.send({
      address: wallet,
      abi: passkeyAccountAbi,
      functionName: "execute",
      args: [target, data, deadline, auth],
    } as never);
    return receipt.transactionHash;
  }

  /** Puts one batch fingerprint on-chain. Returns the transaction and the contract's batch number. */
  async anchor(root: Hex, windowStart: Date, windowEnd: Date, entries: number) {
    const receipt = await this.send({
      address: this.config.contributionLog,
      abi: contributionLogAbi,
      functionName: "anchor",
      args: [this.config.appId, root, toSeconds(windowStart), toSeconds(windowEnd), entries],
    } as never);
    const [event] = parseEventLogs({ abi: contributionLogAbi, logs: receipt.logs, eventName: "Anchored" });
    return { txHash: receipt.transactionHash, chainBatch: event.args.batch };
  }
}

export interface RequestAnchorer {
  anchorRequests(root: Hex, windowStart: Date, windowEnd: Date, leaves: number): Promise<{ txHash: Hex; chainBatch: bigint }>;
}

/** Puts one request-batch fingerprint on-chain (RequestLog.anchor). */
export async function anchorRequests(chain: ChainClient, root: Hex, windowStart: Date, windowEnd: Date, leaves: number) {
  if (!chain.config.requestLog) throw new Error("S4_REQUEST_LOG is not set");
  const hash = await chain.wallet.writeContract({
    address: chain.config.requestLog,
    abi: requestLogAbi,
    functionName: "anchor",
    args: [root, toSeconds(windowStart), toSeconds(windowEnd), leaves],
  } as never);
  const receipt = await chain.public.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`transaction ${hash} failed`);
  const [event] = parseEventLogs({ abi: requestLogAbi, logs: receipt.logs, eventName: "Anchored" });
  return { txHash: receipt.transactionHash, chainBatch: event.args.batch };
}

/** Anchors every closed request batch that isn't on-chain yet, oldest first (stops at the first failure). */
export async function anchorPendingRequests(db: Db, anchor: RequestAnchorer["anchorRequests"]): Promise<number> {
  const { rows } = await db.query<{ id: number; root: Hex; window_start: Date; window_end: Date; leaf_count: number }>(
    `SELECT id, root, window_start, window_end, leaf_count FROM request_batches WHERE tx_hash IS NULL ORDER BY id`,
  );
  let done = 0;
  for (const b of rows) {
    const { txHash, chainBatch } = await anchor(b.root, new Date(b.window_start), new Date(b.window_end), b.leaf_count);
    await db.query(`UPDATE request_batches SET tx_hash = $1, chain_batch = $2 WHERE id = $3`, [txHash, chainBatch.toString(), b.id]);
    done++;
  }
  return done;
}

/** Who is who, read from the chain: login person -> wallet -> on-chain person; circle members -> login people. */
export function chainDirectory(db: Db, chain: ChainClient) {
  const { identity, circles } = chain.config;
  if (!identity || !circles) throw new Error("S4_IDENTITY and S4_CIRCLES are needed for the request service");
  const read = chain.public.readContract.bind(chain.public) as (args: unknown) => Promise<unknown>;
  const isMember = async (id: bigint) => {
    if (id === 0n) return false;
    const p = (await read({ address: identity, abi: identityAbi, functionName: "person", args: [id] })) as { member: boolean };
    return p.member && !((await read({ address: identity, abi: identityAbi, functionName: "frozen", args: [id] })) as boolean);
  };
  return {
    async personOf(loginId: string) {
      const { rows } = await db.query<{ wallet: Address | null }>("SELECT wallet FROM people WHERE person_id = $1", [loginId]);
      if (!rows[0]?.wallet) return undefined;
      const id = (await read({ address: identity, abi: identityAbi, functionName: "idOf", args: [rows[0].wallet] })) as bigint;
      return (await isMember(id)) ? id : undefined;
    },
    async members(circle: bigint) {
      const ids = (await read({ address: circles, abi: circlesAbi, functionName: "membersOf", args: [circle] })) as bigint[];
      const keys = await Promise.all(
        ids.map(async (id) => ((await read({ address: identity, abi: identityAbi, functionName: "person", args: [id] })) as { key: Address }).key),
      );
      const { rows } = await db.query<{ person_id: string; wallet: string }>(
        "SELECT person_id, lower(wallet) AS wallet FROM people WHERE lower(wallet) = ANY($1)",
        [keys.map((k) => k.toLowerCase())],
      );
      const byWallet = new Map(rows.map((r) => [r.wallet, r.person_id]));
      return ids.map((personId, i) => ({ personId, loginId: byWallet.get(keys[i].toLowerCase()) }));
    },
    async isGuest(circle: bigint, person: bigint) {
      return (await read({ address: circles, abi: circlesAbi, functionName: "isGuest", args: [circle, person] })) as boolean;
    },
  };
}

/**
 * Anchors every closed batch that isn't on-chain yet, oldest first.
 * Stops at the first failure so batches always land in order; the next run retries.
 */
export async function anchorPending(db: Db, chain: ChainClient): Promise<number> {
  const { rows } = await db.query<{ id: number; root: Hex; window_start: Date; window_end: Date; entry_count: number }>(
    `SELECT id, root, window_start, window_end, entry_count FROM batches WHERE tx_hash IS NULL ORDER BY id`,
  );
  let done = 0;
  for (const b of rows) {
    const { txHash, chainBatch } = await chain.anchor(
      b.root,
      new Date(b.window_start),
      new Date(b.window_end),
      b.entry_count,
    );
    await db.query(`UPDATE batches SET tx_hash = $1, chain_batch = $2 WHERE id = $3`, [
      txHash,
      chainBatch.toString(),
      b.id,
    ]);
    done++;
  }
  return done;
}

/** Whole seconds, rounded so a window never claims to end later than it did. */
function toSeconds(d: Date): bigint {
  return BigInt(Math.floor(d.getTime() / 1000));
}
