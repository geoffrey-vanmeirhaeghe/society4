// SPDX-License-Identifier: EUPL-1.2
// Moving networks end to end: two local chains (anvil), a lived-in "old" one and a fresh "new" one.
// Needs Foundry (`forge build` in contracts/). Skipped when anvil isn't installed.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, http, keccak256, encodeAbiParameters, parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { differences, migrationAbi, replay, snapshot, type Contracts } from "../src/migrate.js";

const OUT = new URL("../../contracts/out/", import.meta.url);
const hasAnvil = spawnSync("anvil", ["--version"]).status === 0 && existsSync(new URL("RequestLog.sol/RequestLog.json", OUT));

// anvil's well-known dev keys
const ADMIN = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as Hex;
const ANN = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as Hex;
const BERT = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a" as Hex;
const CAS = "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6" as Hex;
const DIRK = "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a" as Hex;
const SERVER = "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba" as Hex;
const addr = (k: Hex) => privateKeyToAccount(k).address;

const abi = parseAbi([
  "function addFounder(address key) returns (uint256)",
  "function requestToJoin() returns (uint256)",
  "function vouch(uint256 candidate)",
  "function setBackupKey(address backupKey)",
  "function create(bytes32 agreement) returns (uint256)",
  "function invite(uint256 circle, uint256 person)",
  "function accept(uint256 circle)",
  "function approveInvite(uint256 circle, uint256 person)",
  "function leave(uint256 circle)",
  "function registerApp(address server) returns (uint256)",
  "function setAppStatus(uint256 app, uint8 status)",
  "function anchor(bytes32 root, uint64 windowStart, uint64 windowEnd, uint32 leaves) returns (uint256)",
  "struct Entry { uint256 circle; uint256 helper; uint256 helped; bytes32 request; bytes32 details; }",
  "function object(uint256 batch, Entry entry, bytes32[] proof, bytes32 reason)",
  "function leaf(Entry entry) pure returns (bytes32)",
]);
const anchorEntries = parseAbi(["function anchor(uint256 app, bytes32 root, uint64 windowStart, uint64 windowEnd, uint32 entries) returns (uint256)"]);

class LocalChain {
  proc?: ChildProcess;
  readonly url: string;
  readonly pub: PublicClient;
  constructor(readonly port: number) {
    this.url = `http://127.0.0.1:${port}`;
    this.pub = createPublicClient({ chain: foundry, transport: http(this.url) }) as PublicClient;
  }
  async start() {
    this.proc = spawn("anvil", ["--port", String(this.port), "--silent"]);
    for (let i = 0; i < 50; i++) {
      try {
        return void (await this.pub.getChainId());
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
  }
  as = (key: Hex) => createWalletClient({ chain: foundry, transport: http(this.url), account: privateKeyToAccount(key) });
  async deploy(name: string, args: unknown[] = [], file = name): Promise<Address> {
    const artifact = JSON.parse(readFileSync(new URL(`${file}.sol/${name}.json`, OUT), "utf8"));
    const hash = await this.as(ADMIN).deployContract({ abi: artifact.abi, bytecode: artifact.bytecode.object, args });
    return (await this.pub.waitForTransactionReceipt({ hash })).contractAddress!;
  }
  async send(key: Hex, address: Address, functionName: string, args: unknown[] = [], useAbi: readonly unknown[] = abi) {
    const hash = await this.as(key).writeContract({ address, abi: useAbi, functionName, args } as never);
    const r = await this.pub.waitForTransactionReceipt({ hash });
    if (r.status !== "success") throw new Error(`${functionName} failed`);
  }
  async backbone(): Promise<Contracts> {
    const identity = await this.deploy("Identity", [addr(ADMIN)]);
    const circles = await this.deploy("Circles", [identity]);
    const requestLog = await this.deploy("RequestLog", [identity, addr(SERVER)]);
    const contributionLog = await this.deploy("ContributionLog", [identity, circles, requestLog]);
    return { identity, circles, requestLog, contributionLog };
  }
  async now() {
    return (await this.pub.getBlock()).timestamp;
  }
}

describe.skipIf(!hasAnvil)("moving to a new network", { timeout: 60_000 }, () => {
  const base = 9545 + Math.floor(Math.random() * 1000);
  const oldNet = new LocalChain(base);
  const newNet = new LocalChain(base + 1);
  let oldC: Contracts;

  beforeAll(async () => {
    await Promise.all([oldNet.start(), newNet.start()]);
    oldC = await oldNet.backbone();
    const { identity, circles, requestLog, contributionLog } = oldC;
    // People: three founders, and Dirk who was vouched in by Ann and Bert. Ann has a backup key.
    for (const k of [ANN, BERT, CAS]) await oldNet.send(ADMIN, identity, "addFounder", [addr(k)]);
    await oldNet.send(DIRK, identity, "requestToJoin");
    await oldNet.send(ANN, identity, "vouch", [4n]);
    await oldNet.send(BERT, identity, "vouch", [4n]);
    await oldNet.send(ANN, identity, "setBackupKey", [addr(SERVER)]);
    // A daycare circle: Ann starts it, Bert and Cas join, Bert leaves again.
    await oldNet.send(ANN, circles, "create", [keccak256("0x01")]);
    for (const p of [2n, 3n]) await oldNet.send(ANN, circles, "invite", [1n, p]);
    await oldNet.send(BERT, circles, "accept", [1n]);
    await oldNet.send(BERT, circles, "approveInvite", [1n, 3n]); // new circles ask everyone by default
    await oldNet.send(CAS, circles, "accept", [1n]);
    await oldNet.send(BERT, circles, "leave", [1n]);
    // Ann asked; Cas helped; Ann objected (still standing).
    const request = keccak256("0x02");
    const t = await oldNet.now();
    const reqLeaf = keccak256(keccak256(encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }, { type: "bytes32" }], [1n, 1n, request])));
    await oldNet.send(SERVER, requestLog, "anchor", [reqLeaf, t - 100n, t - 50n, 1]);
    await oldNet.send(ANN, contributionLog, "registerApp", [addr(SERVER)]);
    await oldNet.send(ADMIN, contributionLog, "setAppStatus", [1n, 1]);
    const entry = { circle: 1n, helper: 3n, helped: 1n, request, details: keccak256("0x03") };
    const leaf = (await oldNet.pub.readContract({ address: contributionLog, abi, functionName: "leaf", args: [entry] })) as Hex;
    await oldNet.send(SERVER, contributionLog, "anchor", [1n, leaf, t - 40n, t - 10n, 1], anchorEntries);
    await oldNet.send(ANN, contributionLog, "object", [1n, entry, [], keccak256("0x04")]);
  }, 60_000);

  afterAll(() => {
    oldNet.proc?.kill();
    newNet.proc?.kill();
  });

  it("copies everything over, closes importing, and the new network matches exactly", async () => {
    const snap = await snapshot(oldNet.pub, oldC);
    expect(snap.people).toHaveLength(4);
    expect(snap.vouches).toHaveLength(2);
    expect(snap.circleHistory).toEqual([["join", "1", "1"], ["join", "1", "2"], ["join", "1", "3"], ["leave", "1", "2"]]);
    expect(snap.objections).toHaveLength(1);

    const newC = await newNet.backbone();
    const send = (address: Address, functionName: string, args: unknown[], useAbi: readonly unknown[] = migrationAbi) =>
      newNet.send(ADMIN, address, functionName, args, useAbi);
    await replay(newNet.pub, send, newC, snap);

    const after = await snapshot(newNet.pub, newC);
    expect(differences(snap, after)).toEqual([]);
    for (const a of Object.values(newC)) {
      expect(await newNet.pub.readContract({ address: a, abi: migrationAbi, functionName: "importOpen" })).toBe(false);
    }
    // A second run is refused: importing is closed for good.
    await expect(replay(newNet.pub, send, newC, snap)).rejects.toThrow(/closed/);
  });

  it("notices when the new network differs", async () => {
    const snap = await snapshot(oldNet.pub, oldC);
    const tampered = { ...snap, people: snap.people.map((p, i) => (i === 0 ? { ...p, joinedAt: "1" } : p)) };
    expect(differences(snap, tampered)).toEqual(["people"]);
  });
});
