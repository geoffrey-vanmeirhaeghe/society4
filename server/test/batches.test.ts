// SPDX-License-Identifier: EUPL-1.2
import { describe, expect, it } from "vitest";
import { buildBatch, MAX_OBJECTS_PER_BATCH, syncApps, writePending, type Batch, type LogWriter } from "../src/batches.js";
import { addContribution, linkPerson, registerApp, saveCircle } from "../src/intake.js";
import { moveLog } from "../src/migrate.js";
import type { Db } from "../src/db.js";
import { testDb } from "./helpers.js";

const fp = (n: number) => ("0x" + n.toString(16).padStart(64, "0")) as `0x${string}`;
const info = () => fp(0);

/** A stand-in for the log contract: same rules for windows and pauses. */
function fakeLog() {
  const state = { registered: new Set<bigint>(), paused: new Set<bigint>(), batches: [] as Batch[], lastEnd: 0, calls: [] as string[] };
  const log: LogWriter = {
    async registerApp(app) {
      state.calls.push(`register ${app}`);
      state.registered.add(app);
    },
    async setPaused(app, p) {
      state.calls.push(`${p ? "pause" : "resume"} ${app}`);
      if (p) state.paused.add(app);
      else state.paused.delete(app);
    },
    async writeBatch(b) {
      const start = Math.floor(b.windowStart.getTime() / 1000);
      if (state.lastEnd && start !== state.lastEnd) throw new Error("BadWindow");
      for (const o of [...b.circles, ...b.contributions]) {
        if (!state.registered.has(o.app) || state.paused.has(o.app)) throw new Error("app can't write");
      }
      state.lastEnd = Math.floor(b.windowEnd.getTime() / 1000);
      state.batches.push(b);
      state.calls.push(`batch ${b.id}`);
      return { txHash: fp(1000 + b.id), chainBatch: BigInt(state.batches.length) };
    },
  };
  return { log, state };
}

async function app(db: Db, client: string) {
  const { id } = await registerApp(db, { name: client, team: "T", codeUrl: "https://x.example", loginClient: client });
  const ann = await linkPerson(db, id, "ann");
  const bert = await linkPerson(db, id, "bert");
  const circle = await saveCircle(db, id, null, { agreement: fp(1), members: [ann, bert], guests: [] });
  const help = () => addContribution(db, id, { circle, at: new Date(), ref: fp(2), requestors: [ann], contributors: [bert], split: [10_000] });
  return { id, circle, help };
}

const later = (s: number) => new Date(Date.now() + s * 1000);

describe("batches", () => {
  it("writes new apps first, then everything they sent in one batch", async () => {
    const db = await testDb();
    const daycare = await app(db, "daycare");
    await daycare.help();
    const { log, state } = fakeLog();
    await syncApps(db, log, info);
    const b = (await buildBatch(db, later(2)))!;
    expect(b.circles).toHaveLength(1);
    expect(b.contributions[0]).toMatchObject({ app: 1n, circle: 1n, requestors: [1n], contributors: [2n], split: [10_000] });
    expect(await writePending(db, log)).toBe(1);
    expect(state.calls).toEqual(["register 1", "batch 1"]);
    expect((await db.query("SELECT tx_hash FROM batches")).rows[0]).toEqual({ tx_hash: fp(1001) });
  });

  it("waits for apps that aren't on-chain yet", async () => {
    const db = await testDb();
    await (await app(db, "daycare")).help();
    expect(await buildBatch(db, later(2))).toBeUndefined();
  });

  it("starts each window where the last one ended, and never puts an object in two batches", async () => {
    const db = await testDb();
    const daycare = await app(db, "daycare");
    const { log } = fakeLog();
    await syncApps(db, log, info);
    const first = (await buildBatch(db, later(2)))!;
    expect(await buildBatch(db, later(3))).toBeUndefined();
    await daycare.help();
    const second = (await buildBatch(db, later(5)))!;
    expect(second.windowStart).toEqual(first.windowEnd);
    expect(second.circles).toHaveLength(0);
    expect(second.contributions).toHaveLength(1);
    expect(await writePending(db, log)).toBe(2);
  });

  it("holds back a paused app's objects until it is resumed", async () => {
    const db = await testDb();
    const daycare = await app(db, "daycare");
    const food = await app(db, "food");
    const { log, state } = fakeLog();
    await syncApps(db, log, info);
    await db.query("UPDATE apps SET paused = true WHERE id = $1", [daycare.id]);
    await syncApps(db, log, info);
    const b = (await buildBatch(db, later(2)))!;
    expect(b.circles.map((c) => c.app)).toEqual([BigInt(food.id)]);
    await writePending(db, log);
    await db.query("UPDATE apps SET paused = false WHERE id = $1", [daycare.id]);
    await syncApps(db, log, info);
    const next = (await buildBatch(db, later(3)))!;
    expect(next.circles.map((c) => c.app)).toEqual([BigInt(daycare.id)]);
    await writePending(db, log);
    expect(state.calls).toEqual(["register 1", "register 2", "pause 1", "batch 1", "resume 1", "batch 2"]);
  });

  it("cuts a busy hour into several batches", async () => {
    const db = await testDb();
    const daycare = await app(db, "daycare");
    const { log } = fakeLog();
    await syncApps(db, log, info);
    await buildBatch(db, later(1)); // the circle
    for (let i = 0; i < MAX_OBJECTS_PER_BATCH + 5; i++) {
      await daycare.help();
      // spread them over time, as a real hour would
      await db.query("UPDATE contributions SET created_at = $2 WHERE id = $1", [i + 1, later(10 + i)]);
    }
    const a = (await buildBatch(db, later(1000)))!;
    const b = (await buildBatch(db, later(1000)))!;
    expect(a.contributions).toHaveLength(MAX_OBJECTS_PER_BATCH);
    expect(b.contributions).toHaveLength(5);
    expect(b.windowStart).toEqual(a.windowEnd);
  });

  it("writes everything again on a new network, with the same numbers and windows", async () => {
    const db = await testDb();
    const daycare = await app(db, "daycare");
    await app(db, "food");
    const old = fakeLog();
    await syncApps(db, old.log, info);
    await buildBatch(db, later(2));
    await daycare.help();
    await buildBatch(db, later(4));
    await writePending(db, old.log);
    await db.query("UPDATE apps SET paused = true WHERE id = 2");
    await syncApps(db, old.log, info);

    const fresh = fakeLog();
    expect(await moveLog(db, fresh.log, info)).toEqual({ apps: 2, batches: 2 });
    expect(fresh.state.calls).toEqual(["register 1", "register 2", "batch 1", "batch 2", "pause 2"]);
    expect(fresh.state.batches).toEqual(old.state.batches);
  });
});
