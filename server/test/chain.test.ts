// End-to-end against a local chain (anvil) with the real contracts from ../contracts.
// Needs Foundry: run `forge build` in contracts/ first. Skipped when anvil isn't installed.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, encodeFunctionData, http, parseAbi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildBatch, proofFor } from "../src/batches.js";
import { anchorPending, anchorPendingRequests, anchorRequests, chainDirectory, ChainClient } from "../src/chain.js";
import { addEntry, getEntry } from "../src/entries.js";
import { buildRequestBatch, requestProofFor } from "../src/request-batches.js";
import { createRequest, doneChallenge, markDone, offerHelp } from "../src/requests.js";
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
  "function setAppStatus(uint256 app, uint8 status)",
  "struct Entry { uint256 circle; uint256 helper; uint256 helped; bytes32 request; bytes32 details; }",
  "struct RequestRef { uint256 batch; bytes32[] proof; }",
  "function status(uint256 batch, Entry entry, bytes32[] proof, RequestRef request) view returns (uint8)",
]);

describe.skipIf(!hasAnvil)("on a local chain", { timeout: 30_000 }, () => {
  let anvil: ChildProcess;
  let addresses: { identity: Address; circles: Address; requests: Address; log: Address; factory: Address };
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
    const requests = await deploy("RequestLog", [identity, privateKeyToAccount(SERVER).address]);
    const log = await deploy("ContributionLog", [identity, circles, requests]);
    const factory = await deploy("PasskeyAccountFactory");
    addresses = { identity, circles, requests, log, factory };

    await write(ADMIN, identity, identityAbi, "addFounder", [privateKeyToAccount(LEAD).address]);
    await write(LEAD, log, logAbi, "registerApp", [privateKeyToAccount(SERVER).address]);
    await write(ADMIN, log, logAbi, "setAppStatus", [1n, 1]); // the core team approves it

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
      requestLog: addresses.requests,
      identity: addresses.identity,
      circles: addresses.circles,
    });

  it("from request to confirmed help: the contract checks the person helped really asked", async () => {
    const db = await testDb();
    const key = testKey();
    const chain = client();
    const dir = chainDirectory(db, chain);
    // Bob and Carol use the Society4 login; their wallets are their on-chain keys.
    const bobPasskey = new TestPasskey();
    await db.query("INSERT INTO people (person_id, wallet) VALUES ('bob', $1), ('carol', $2), ('stranger', $3)", [
      privateKeyToAccount(BOB).address,
      privateKeyToAccount(CAROL).address,
      privateKeyToAccount(LEAD).address,
    ]);
    await db.query("INSERT INTO passkeys (credential_id, person_id, qx, qy) VALUES ('cred-bob', 'bob', $1, $2)", [bobPasskey.qx, bobPasskey.qy]);
    expect(await dir.personOf("bob")).toBe(2n);
    expect((await dir.members(1n)).map((m) => m.loginId)).toEqual(["bob", "carol"]);

    // The lead is a member, but not in the circle: can't ask there.
    await expect(createRequest(db, key, dir, "stranger", { circle: 1n, details: { what: "x" } })).rejects.toThrow(/not in this circle/);
    const id = await createRequest(db, key, dir, "carol", { circle: 1n, details: { what: "pick up the kids" } });
    await offerHelp(db, dir, "bob", id);
    const challenge = await doneChallenge(db, "bob", id);
    const origin = "https://app.society4.example";
    const [entryId] = await markDone(db, key, "bob", id, { challenge, assertion: bobPasskey.assert(challenge, "cred-bob", origin) }, [origin]);
    // A dishonest server slips in an entry nobody asked for.
    const fake = await addEntry(db, key, { circle: 1n, helper: 2n, helped: 3n, request: REQ, details: { day: "tuesday" } });

    await new Promise((r) => setTimeout(r, 1100)); // windows are counted in whole seconds
    await buildRequestBatch(db, new Date(Date.now() - 50));
    expect(await anchorPendingRequests(db, (...a) => anchorRequests(chain, ...a))).toBe(1);
    await buildBatch(db, new Date(Date.now() - 50));
    expect(await anchorPending(db, chain)).toBe(1);
    const { rows } = await db.query<{ chain_batch: string; tx_hash: string }>(`SELECT chain_batch, tx_hash FROM batches`);
    expect(rows[0].tx_hash).toMatch(/^0x/);

    const statusOf = async (entry: { id: number; request: Hex; detailsHash: Hex }) => {
      const p = await proofFor(db, entry.id);
      const r = await requestProofFor(db, entry.request, 3n);
      return pub.readContract({
        address: addresses.log,
        abi: logAbi,
        functionName: "status",
        args: [
          BigInt(rows[0].chain_batch),
          { circle: 1n, helper: 2n, helped: 3n, request: entry.request, details: entry.detailsHash },
          p!.proof as Hex[],
          { batch: BigInt(r?.chainBatch ?? 1), proof: (r?.proof ?? []) as Hex[] },
        ],
      });
    };
    const real = await getEntry(db, key, entryId);
    expect(await statusOf({ id: entryId, request: real!.request, detailsHash: real!.detailsHash })).toBe(1); // Waiting: 7-day window
    expect(await statusOf({ id: fake.id, request: REQ, detailsHash: fake.detailsHash })).toBe(5); // NoRequest: never counts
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
