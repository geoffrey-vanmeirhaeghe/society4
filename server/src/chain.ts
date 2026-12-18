// SPDX-License-Identifier: EUPL-1.2
// Writing to the Society4 log on-chain. Only the backbone does this, with its own key, and pays the
// fees. Apps and people never need a chain key.
import {
  createPublicClient,
  createWalletClient,
  http,
  keccak256,
  parseAbi,
  parseEventLogs,
  toHex,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type WalletClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { Batch, LogWriter } from "./batches.js";

export const logAbi = parseAbi([
  "struct CircleUpdate { uint64 app; uint64 circle; bytes32 agreement; uint64[] members; uint64[] guests; }",
  "struct Contribution { uint64 app; uint64 circle; uint64 at; bytes32 ref; uint64[] requestors; uint64[] contributors; uint16[] split; }",
  "function registerApp(uint64 app, bytes32 info)",
  "function setPaused(uint64 app, bool value)",
  "function writeBatch(uint64 windowStart, uint64 windowEnd, CircleUpdate[] circles, Contribution[] contributions) returns (uint64)",
  "function registered(uint64 app) view returns (bool)",
  "function paused(uint64 app) view returns (bool)",
  "function batchCount() view returns (uint64)",
  "event BatchWritten(uint64 indexed batch, uint64 windowStart, uint64 windowEnd, uint32 circles, uint32 contributions)",
  "event AppRegistered(uint64 indexed app, bytes32 info)",
  "event AppPaused(uint64 indexed app, bool paused)",
  "event CircleUpdated(uint64 indexed batch, uint64 indexed app, uint64 indexed circle, bytes32 agreement, uint64[] members, uint64[] guests)",
  "event Contributed(uint64 indexed batch, uint64 indexed app, uint64 indexed circle, uint64 at, bytes32 ref, uint64[] requestors, uint64[] contributors, uint16[] split)",
  "event AdminChanged(address admin)",
  "event WriterChanged(address writer)",
]);

/** The fingerprint of an app's public details, as registered on-chain. */
export function appInfo(a: { name: string; team: string; code_url: string }): Hex {
  return keccak256(toHex(JSON.stringify([a.name, a.team, a.code_url])));
}

export interface ChainConfig {
  rpcUrl: string;
  chain?: Chain;
  /** The backbone's own key: the log's writer. It pays the fees. */
  serverKey: Hex;
  log: Address;
}

const seconds = (d: Date) => BigInt(Math.floor(d.getTime() / 1000));

export class ChainClient implements LogWriter {
  readonly public: PublicClient;
  readonly wallet: WalletClient;

  constructor(readonly config: ChainConfig) {
    const transport = http(config.rpcUrl);
    this.public = createPublicClient({ chain: config.chain, transport });
    this.wallet = createWalletClient({ chain: config.chain, transport, account: privateKeyToAccount(config.serverKey) });
  }

  private async send(functionName: string, args: unknown[]) {
    const hash = await this.wallet.writeContract({ address: this.config.log, abi: logAbi, functionName, args } as never);
    const receipt = await this.public.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`transaction ${hash} failed`);
    return receipt;
  }

  private read<T>(functionName: string, args: unknown[]): Promise<T> {
    return this.public.readContract({ address: this.config.log, abi: logAbi, functionName, args } as never) as Promise<T>;
  }

  async registerApp(app: bigint, info: Hex) {
    // Safe to repeat: after a crash the app may already be there.
    if (await this.read<boolean>("registered", [app])) return;
    await this.send("registerApp", [app, info]);
  }

  async setPaused(app: bigint, paused: boolean) {
    if ((await this.read<boolean>("paused", [app])) === paused) return;
    await this.send("setPaused", [app, paused]);
  }

  async writeBatch(batch: Batch) {
    // Safe to repeat: if this batch already landed (a crash before the database was updated), find it.
    const count = await this.read<bigint>("batchCount", []);
    if (count >= BigInt(batch.id)) {
      const [log] = await this.public.getContractEvents({
        address: this.config.log,
        abi: logAbi,
        eventName: "BatchWritten",
        args: { batch: BigInt(batch.id) },
        fromBlock: 0n,
      });
      if (!log) throw new Error(`batch ${batch.id} is on-chain but its transaction wasn't found`);
      return { txHash: log.transactionHash, chainBatch: BigInt(batch.id) };
    }
    const receipt = await this.send("writeBatch", [seconds(batch.windowStart), seconds(batch.windowEnd), batch.circles, batch.contributions]);
    const [event] = parseEventLogs({ abi: logAbi, logs: receipt.logs, eventName: "BatchWritten" });
    return { txHash: receipt.transactionHash, chainBatch: event.args.batch };
  }
}
