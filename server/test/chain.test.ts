// End-to-end against a local chain (anvil) with the real contracts from ../contracts.
// Needs Foundry: run `forge build` in contracts/ first. Skipped when anvil isn't installed.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, encodeFunctionData, http, parseAbi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildBatch, proofFor } from "../src/batches.js";
import { anchorPending, ChainClient } from "../src/chain.js";
import { addEntry } from "../src/entries.js";
import { testDb, testKey } from "./helpers.js";
import { TestPasskey } from "./passkey.js";

const OUT = new URL("../../contracts/out/", import.meta.url);
const hasAnvil = spawnSync("anvil", ["--version"]).status === 0 && existsSync(new URL("Identity.sol/Identity.json", OUT));

// anvil's well-known dev keys
const ADMIN = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as Hex;
const LEAD = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as Hex;
const SERVER = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a" as Hex;
const BOB = "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6" as Hex;
const CAROL = "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a" as Hex;
const REQ = `0x${"aa".repeat(32)}` as const;
const PORT = 8545 + Math.floor(Math.random() * 1000);
const rpcUrl = `http://127.0.0.1:${PORT}`;

const identityAbi = parseAbi([
  "function addFounder(address key) returns (uint256)",
  "function requestToJoin() returns (uint256)",
  "function idOf(address key) view returns (uint256)",
]);
const circlesAbi = parseAbi([
  "function create(bytes32 agreement) returns (uint256)",
  "function invite(uint256 circle, uint256 person)",
  "function accept(uint256 circle)",
]);
const logAbi = parseAbi([
  "function registerApp(address server) returns (uint256)",
  "struct Entry { uint256 circle; uint256 helper; uint256 helped; bytes32 request; bytes32 details; }",
  "function status(uint256 batch, Entry entry, bytes32[] proof) view returns (uint8)",
]);

describe.skipIf(!hasAnvil)("on a local chain", () => {
  let anvil: ChildProcess;
  let addresses: { identity: Address; log: Address; factory: Address };
  const pub = createPublicClient({ chain: foundry, transport: http(rpcUrl) });
  const as = (key: Hex) => createWalletClient({ chain: foundry, transport: http(rpcUrl), account: privateKeyToAccount(key) });

  async function deploy(name: string, args: unknown[] = [], file = name): Promise<Address> {
    const artifact = JSON.parse(readFileSync(new URL(`${file}.sol/${name}.json`, OUT), "utf8"));
    const hash = await as(ADMIN).deployContract({ abi: artifact.abi, bytecode: artifact.bytecode.object, args });
    return (await pub.waitForTransactionReceipt({ hash })).contractAddress!;
  }

  async function write(key: Hex, address: Address, abi: readonly unknown[], functionName: string, args: unknown[] = []) {
    const hash = await as(key).writeContract({ address, abi, functionName, args } as never);
    await pub.waitForTransactionReceipt({ hash });
  }

  beforeAll(async () => {
    anvil = spawn("anvil", ["--port", String(PORT), "--silent"]);
    for (let i = 0; i < 50; i++) {
      try {
        await pub.getChainId();
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    const identity = await deploy("Identity", [privateKeyToAccount(ADMIN).address]);
    const circles = await deploy("Circles", [identity]);
    const log = await deploy("ContributionLog", [identity, circles]);
    const factory = await deploy("PasskeyAccountFactory");
    addresses = { identity, log, factory };

    await write(ADMIN, identity, identityAbi, "addFounder", [privateKeyToAccount(LEAD).address]);
    await write(LEAD, log, logAbi, "registerApp", [privateKeyToAccount(SERVER).address]);

    // People 2 (Bob) and 3 (Carol) form circle 1.
    await write(ADMIN, identity, identityAbi, "addFounder", [privateKeyToAccount(BOB).address]);
    await write(ADMIN, identity, identityAbi, "addFounder", [privateKeyToAccount(CAROL).address]);
    await write(BOB, circles, circlesAbi, "create", [`0x${"11".repeat(32)}`]);
    await write(BOB, circles, circlesAbi, "invite", [1n, 3n]);
    await write(CAROL, circles, circlesAbi, "accept", [1n]);
  }, 30_000);

  afterAll(() => anvil?.kill());

  const client = () =>
    new ChainClient({
      rpcUrl,
      chain: foundry,
      serverKey: SERVER,
      contributionLog: addresses.log,
      passkeyFactory: addresses.factory,
      appId: 1n,
    });

  it("anchors a batch, and the contract accepts the server's proofs", async () => {
    const db = await testDb();
    const key = testKey();
    const entry = await addEntry(db, key, { circle: 1n, helper: 2n, helped: 3n, request: REQ, details: { day: "monday" } });
    await addEntry(db, key, { circle: 1n, helper: 3n, helped: 2n, request: REQ, details: { day: "tuesday" } });
    await new Promise((r) => setTimeout(r, 1100)); // windows are counted in whole seconds
    await buildBatch(db, new Date(Date.now() - 50));

    expect(await anchorPending(db, client())).toBe(1);
    const { rows } = await db.query<{ chain_batch: string; tx_hash: string }>(`SELECT chain_batch, tx_hash FROM batches`);
    expect(rows[0].tx_hash).toMatch(/^0x/);

    const p = await proofFor(db, entry.id);
    const status = await pub.readContract({
      address: addresses.log,
      abi: logAbi,
      functionName: "status",
      args: [BigInt(rows[0].chain_batch), { circle: 1n, helper: 2n, helped: 3n, request: REQ, details: entry.detailsHash }, p!.proof as Hex[]],
    });
    expect(status).toBe(1); // Waiting: inside the 7-day objection window
  });

  it("creates a hidden wallet and relays a passkey-signed action, paying the fee", async () => {
    const chain = client();
    const passkey = new TestPasskey();
    const wallet = await chain.createWallet(passkey.qx, passkey.qy);

    const data = encodeFunctionData({ abi: identityAbi, functionName: "requestToJoin" });
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
    const challenge = await chain.challengeFor(wallet, addresses.identity, data, deadline);
    await chain.relay(wallet, addresses.identity, data, deadline, passkey.signChallenge(challenge));

    const id = await pub.readContract({ address: addresses.identity, abi: identityAbi, functionName: "idOf", args: [wallet] });
    expect(id).toBeGreaterThan(0n);
    expect(await pub.getBalance({ address: wallet })).toBe(0n); // the person holds no money
  });

  it("refuses an action signed by a different passkey", async () => {
    const chain = client();
    const owner = new TestPasskey();
    const wallet = await chain.createWallet(owner.qx, owner.qy);
    const data = encodeFunctionData({ abi: identityAbi, functionName: "requestToJoin" });
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
    const challenge = await chain.challengeFor(wallet, addresses.identity, data, deadline);
    await expect(
      chain.relay(wallet, addresses.identity, data, deadline, new TestPasskey().signChallenge(challenge)),
    ).rejects.toThrow();
  });
});
