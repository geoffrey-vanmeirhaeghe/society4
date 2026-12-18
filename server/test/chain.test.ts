// SPDX-License-Identifier: EUPL-1.2
// The real log contract on a local chain (anvil): apps, circles and help go on-chain under person
// numbers, and a move to a fresh log writes the very same record again.
// Needs Foundry (`forge build` in contracts/). Skipped when anvil isn't installed.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, http, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildBatch, CLOCK_MARGIN_MS, syncApps, writePending } from "../src/batches.js";
import { appInfo, ChainClient, logAbi } from "../src/chain.js";
import { addContribution, linkPerson, registerApp, saveCircle } from "../src/intake.js";
import { moveLog } from "../src/migrate.js";
import { testDb } from "./helpers.js";

const ARTIFACT = new URL("../../contracts/out/Society4Log.sol/Society4Log.json", import.meta.url);
const hasAnvil = spawnSync("anvil", ["--version"]).status === 0 && existsSync(ARTIFACT);

// anvil's well-known dev keys: the admin (core team) and the backbone (writer)
const ADMIN = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as Hex;
const SERVER = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as Hex;
const PORT = 8600 + Math.floor(Math.random() * 300);
const RPC = `http://127.0.0.1:${PORT}`;
const fp = (n: number) => ("0x" + n.toString(16).padStart(64, "0")) as Hex;

describe.skipIf(!hasAnvil)("the Society4 log on a local chain", () => {
  let anvil: ChildProcess;
  const transport = http(RPC);
  const pub = createPublicClient({ chain: foundry, transport });
  const admin = createWalletClient({ chain: foundry, transport, account: privateKeyToAccount(ADMIN) });

  async function deploy(): Promise<Address> {
    const { abi, bytecode } = JSON.parse(readFileSync(ARTIFACT, "utf8"));
    const hash = await admin.deployContract({ abi, bytecode: bytecode.object, args: [admin.account.address, privateKeyToAccount(SERVER).address] });
    return (await pub.waitForTransactionReceipt({ hash })).contractAddress!;
  }

  async function record(log: Address) {
    const events = await pub.getContractEvents({ address: log, abi: logAbi, fromBlock: 0n });
    return events.map((e) => ({ name: e.eventName, args: e.args }));
  }

  beforeAll(async () => {
    anvil = spawn("anvil", ["--port", String(PORT), "--silent"], { stdio: "ignore" });
    for (let i = 0; i < 50; i++) {
      try {
        await pub.getChainId();
        return;
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
  });
  afterAll(() => void anvil?.kill());

  it("writes circles and help under person numbers, and moves them to a new log unchanged", async () => {
    const db = await testDb();
    const { id } = await registerApp(db, { name: "Daycare", team: "Parents", codeUrl: "https://code.example/daycare", loginClient: "daycare" });
    const ann = await linkPerson(db, id, "ann");
    const bert = await linkPerson(db, id, "bert");
    const circle = await saveCircle(db, id, null, { agreement: fp(1), members: [ann, bert], guests: [] });
    await addContribution(db, id, { circle, at: new Date(), ref: fp(9), requestors: [ann], contributors: [bert], split: [10_000] });

    const oldLog = await deploy();
    const chain = new ChainClient({ rpcUrl: RPC, chain: foundry, serverKey: SERVER, log: oldLog });
    await syncApps(db, chain, appInfo);
    // An hour later on the chain. The backbone closes windows a minute behind its clock (CLOCK_MARGIN_MS).
    await pub.request({ method: "evm_increaseTime" as never, params: [3600] as never });
    await pub.request({ method: "evm_mine" as never, params: [] as never });
    const chainNow = Number((await pub.getBlock()).timestamp) * 1000;
    expect(await buildBatch(db, new Date(chainNow - CLOCK_MARGIN_MS))).toBeDefined();
    expect(await writePending(db, chain)).toBe(1);

    const before = await record(oldLog);
    const contributed = before.find((e) => e.name === "Contributed")!;
    expect(contributed.args).toMatchObject({ batch: 1n, app: 1n, circle: 1n, ref: fp(9), requestors: [1n], contributors: [2n], split: [10_000] });
    expect(before.find((e) => e.name === "CircleUpdated")!.args).toMatchObject({ members: [1n, 2n], guests: [] });

    // Pause, then move to a fresh log: same apps, same batches, same pause.
    await db.query("UPDATE apps SET paused = true");
    await syncApps(db, chain, appInfo);
    const newLog = await deploy();
    await moveLog(db, new ChainClient({ rpcUrl: RPC, chain: foundry, serverKey: SERVER, log: newLog }));
    const after = await record(newLog);
    const old = await record(oldLog);
    const strip = (r: typeof before) => r.filter((e) => !["AdminChanged", "WriterChanged"].includes(e.name));
    expect(strip(after)).toEqual(strip(old));
    expect(await pub.readContract({ address: newLog, abi: logAbi, functionName: "paused", args: [1n] })).toBe(true);
  });
});
