// SPDX-License-Identifier: EUPL-1.2
// The open door on a local chain (anvil) with the real Identity and wallet contracts: anyone who signs
// up becomes a member, and a lost passkey is recovered by email (14 days, cancellable by the old key).
// Needs Foundry: run `forge build` in contracts/ first. Skipped when anvil isn't installed.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, encodeFunctionData, http, parseAbi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ChainClient } from "../src/chain.js";
import { chainDoor, openDoorRound, type Door } from "../src/open-door.js";
import { testDb } from "./helpers.js";
import { TestPasskey } from "./passkey.js";

const OUT = new URL("../../contracts/out/", import.meta.url);
const hasAnvil = spawnSync("anvil", ["--version"]).status === 0 && existsSync(new URL("Identity.sol/Identity.json", OUT));

const ADMIN = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as Hex;
const SERVER = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a" as Hex;
const PORT = 9545 + Math.floor(Math.random() * 1000);
const rpcUrl = `http://127.0.0.1:${PORT}`;
const DAY = 86_400;

const abi = parseAbi([
  "struct Person { address key; bool member; uint64 joinedAt; uint8 vouches; }",
  "function setPlugin(address plugin, bool allowed)",
  "function person(uint256 id) view returns (Person)",
  "function idOf(address key) view returns (uint256)",
  "function requestRecovery(uint256 id)",
  "function cancelRecovery()",
  "function vouch(uint256 candidate)",
]);

describe.skipIf(!hasAnvil)("the open door, on a local chain", { timeout: 60_000 }, () => {
  let anvil: ChildProcess;
  let identity: Address;
  let chain: ChainClient;
  let door: Door;
  const pub = createPublicClient({ chain: foundry, transport: http(rpcUrl) });
  const admin = createWalletClient({ chain: foundry, transport: http(rpcUrl), account: privateKeyToAccount(ADMIN) });
  const quiet = { warn: () => {} };

  async function deploy(name: string, args: unknown[] = [], file = name): Promise<Address> {
    const artifact = JSON.parse(readFileSync(new URL(`${file}.sol/${name}.json`, OUT), "utf8"));
    const hash = await admin.deployContract({ abi: artifact.abi, bytecode: artifact.bytecode.object, args });
    return (await pub.waitForTransactionReceipt({ hash })).contractAddress!;
  }
  const later = async (seconds: number) => {
    await pub.request({ method: "evm_increaseTime" as never, params: [seconds] as never });
    await pub.request({ method: "evm_mine" as never, params: [] as never });
  };
  const person = (id: bigint) => pub.readContract({ address: identity, abi, functionName: "person", args: [id] });
  const idOf = (key: Address) => pub.readContract({ address: identity, abi, functionName: "idOf", args: [key] });
  /** The person's phone signs a call to Identity with its passkey; the backbone relays it. */
  async function signed(passkey: TestPasskey, wallet: Address, functionName: string, args: unknown[]) {
    const data = encodeFunctionData({ abi, functionName, args } as never);
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 30 * DAY);
    const challenge = await chain.challengeFor(wallet, identity, data, deadline);
    await chain.relay(wallet, identity, data, deadline, passkey.signChallenge(challenge));
  }
  /** Someone signs up at the login with a passkey; the backbone makes their wallet. */
  async function signUp(db: Awaited<ReturnType<typeof testDb>>, loginId: string, passkey: TestPasskey) {
    const wallet = await chain.createWallet(passkey.qx, passkey.qy);
    await db.query("INSERT INTO people (person_id, wallet) VALUES ($1, $2)", [loginId, wallet]);
    await addPasskey(db, loginId, passkey);
    return wallet;
  }
  async function addPasskey(db: Awaited<ReturnType<typeof testDb>>, loginId: string, passkey: TestPasskey) {
    await db.query("INSERT INTO people (person_id) VALUES ($1) ON CONFLICT DO NOTHING", [loginId]);
    await db.query("INSERT INTO passkeys (credential_id, person_id, qx, qy) VALUES ($1, $2, $3, $4)", [
      passkey.qx,
      loginId,
      passkey.qx.toLowerCase(),
      passkey.qy.toLowerCase(),
    ]);
    return chain.createWallet(passkey.qx, passkey.qy);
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
    identity = await deploy("Identity", [admin.account.address]);
    const factory = await deploy("PasskeyAccountFactory");
    chain = new ChainClient({ rpcUrl, chain: foundry, serverKey: SERVER, contributionLog: identity, passkeyFactory: factory, appId: 1n, identity });
    door = chainDoor(chain);
  });
  afterAll(() => void anvil?.kill());

  it("does nothing until the admin switched the plugin on and the 7 days passed", async () => {
    const db = await testDb();
    await signUp(db, "early", new TestPasskey());
    expect((await openDoorRound(db, door, quiet)).active).toBe(false);
    const hash = await admin.writeContract({ address: identity, abi, functionName: "setPlugin", args: [door.self, true] });
    await pub.waitForTransactionReceipt({ hash });
    await later(6 * DAY);
    expect((await openDoorRound(db, door, quiet)).active).toBe(false);
    await later(DAY);
    expect(await openDoorRound(db, door, quiet)).toMatchObject({ active: true, admitted: 1 });
  });

  it("lets anyone in, and gets them back in by email after 14 days", async () => {
    const db = await testDb();
    const phone = new TestPasskey();
    const wallet = await signUp(db, "ann", phone);
    await openDoorRound(db, door, quiet); // admits Ann, and starts watching recoveries
    const id = await idOf(wallet);
    expect((await person(id)).member).toBe(true);

    // Ann loses her phone. The login's email link lets her make a new passkey on a new phone.
    const newPhone = new TestPasskey();
    const newWallet = await addPasskey(db, "ann", newPhone);
    await signed(newPhone, newWallet, "requestRecovery", [id]);
    // A stranger tries the same for Ann's account, from a passkey of their own login account.
    const stranger = new TestPasskey();
    const strangerWallet = await addPasskey(db, "mallory", stranger);
    await signed(stranger, strangerWallet, "requestRecovery", [id]);

    expect(await openDoorRound(db, door, quiet)).toMatchObject({ approved: 1, completed: 0 });
    await later(13 * DAY);
    expect((await openDoorRound(db, door, quiet)).completed).toBe(0);
    await later(DAY + 60);
    expect((await openDoorRound(db, door, quiet)).completed).toBe(1);

    expect((await person(id)).key).toBe(newWallet);
    expect((await db.query("SELECT wallet FROM people WHERE person_id = 'ann'")).rows[0]).toEqual({ wallet: newWallet });
    expect((await db.query("SELECT topic FROM notifications WHERE person_id = 'ann'")).rows.map((r) => r.topic)).toContain("recovery.completed");
  });

  it("stops when the owner's old phone cancels", async () => {
    const db = await testDb();
    const phone = new TestPasskey();
    const wallet = await signUp(db, "bert", phone);
    await openDoorRound(db, door, quiet);
    const id = await idOf(wallet);

    // Someone got into Bert's email and made a passkey. Bert still has his phone.
    const thief = new TestPasskey();
    const thiefWallet = await addPasskey(db, "bert", thief);
    await signed(thief, thiefWallet, "requestRecovery", [id]);
    expect((await openDoorRound(db, door, quiet)).approved).toBe(1);
    await signed(phone, wallet, "cancelRecovery", []);
    await later(15 * DAY);
    expect((await openDoorRound(db, door, quiet)).completed).toBe(0);
    expect((await person(id)).key).toBe(wallet);
    expect((await db.query("SELECT state FROM email_recoveries")).rows).toEqual([{ state: "cancelled" }]);
  });
});
