// Account alerts against a local chain (anvil) with the real Identity contract.
// Needs Foundry: run `forge build` in contracts/ first. Skipped when anvil isn't installed.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, http, parseAbi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkAccounts } from "../src/account-alerts.js";
import { testDb } from "./helpers.js";

const OUT = new URL("../../contracts/out/", import.meta.url);
const hasAnvil = spawnSync("anvil", ["--version"]).status === 0 && existsSync(new URL("Identity.sol/Identity.json", OUT));

const ADMIN = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as Hex;
const ANN = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as Hex;
const CARD = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a" as Hex;
const STRANGER = "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6" as Hex;
const PORT = 7545 + Math.floor(Math.random() * 1000);
const rpcUrl = `http://127.0.0.1:${PORT}`;
const addr = (k: Hex) => privateKeyToAccount(k).address;

const abi = parseAbi([
  "function addFounder(address key) returns (uint256)",
  "function setBackupKey(address backupKey)",
  "function startBackupRecovery(address newKey)",
  "function requestRecovery(uint256 id)",
]);

describe.skipIf(!hasAnvil)("account alerts", { timeout: 30_000 }, () => {
  let anvil: ChildProcess;
  let identity: Address;
  const pub = createPublicClient({ chain: foundry, transport: http(rpcUrl) });
  const as = (key: Hex) => createWalletClient({ chain: foundry, transport: http(rpcUrl), account: privateKeyToAccount(key) });
  const write = async (key: Hex, functionName: string, args: unknown[] = []) =>
    pub.waitForTransactionReceipt({ hash: await as(key).writeContract({ address: identity, abi, functionName, args } as never) });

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
    const artifact = JSON.parse(readFileSync(new URL("Identity.sol/Identity.json", OUT), "utf8"));
    const hash = await as(ADMIN).deployContract({ abi: artifact.abi, bytecode: artifact.bytecode.object, args: [addr(ADMIN)] });
    identity = (await pub.waitForTransactionReceipt({ hash })).contractAddress!;
    await write(ADMIN, "addFounder", [addr(ANN)]);
  });

  afterAll(() => anvil?.kill());

  it("alerts the owner when a backup is set or used, and stays quiet on a bare request", async () => {
    const db = await testDb();
    await db.query("INSERT INTO people (person_id, wallet) VALUES ('ann', $1)", [addr(ANN)]);
    expect(await checkAccounts(db, pub, identity)).toBe(0); // first run: start from now

    await write(ANN, "setBackupKey", [addr(CARD)]);
    await write(STRANGER, "requestRecovery", [1n]); // anyone can ask; no alert for that alone
    await write(CARD, "startBackupRecovery", ["0x00000000000000000000000000000000000000b0"]);
    await checkAccounts(db, pub, identity);

    const { rows } = await db.query<{ topic: string; channel: string }>("SELECT topic, channel FROM notifications WHERE person_id = 'ann' ORDER BY id");
    expect(rows).toEqual([
      { topic: "account.changed", channel: "push" },
      { topic: "account.changed", channel: "email" },
      { topic: "recovery.started", channel: "push" },
      { topic: "recovery.started", channel: "email" },
    ]);
    expect(await checkAccounts(db, pub, identity)).toBe(0); // nothing twice
  });
});
