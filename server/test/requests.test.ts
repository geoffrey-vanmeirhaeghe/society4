// SPDX-License-Identifier: EUPL-1.2
// The shared request service: every contribution starts from a request.
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { encodeAbiParameters, keccak256, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { buildApi } from "../src/api.js";
import type { Db } from "../src/db.js";
import { getEntry } from "../src/entries.js";
import { recordEvent } from "../src/login-events.js";
import { buildRequestBatch, REQUEST_LEAF_TYPES, requestProofFor } from "../src/request-batches.js";
import { autoConfirmDue, CHALLENGE_TTL_MS, doneChallenge, generateRotations, markDone, type Directory } from "../src/requests.js";
import { testDb, testKey } from "./helpers.js";
import { TestPasskey } from "./passkey.js";

const ORIGIN = "https://app.society4.example";
const CIRCLE = "7";

// Ann, Bert, Cas and Dirk are in daycare circle 7. Eva is a Society4 member, but not in the circle.
// Finn has logged in but isn't a member yet.
const ids: Record<string, bigint> = { ann: 1n, bert: 2n, cas: 3n, dirk: 4n, eva: 5n };
const circle7 = ["ann", "bert", "cas", "dirk"];
const guests = new Set<bigint>(); // people standing in as guests of circle 7
const directory: Directory = {
  personOf: async (login) => ids[login],
  members: async (circle) => (circle === 7n ? circle7.map((l) => ({ personId: ids[l], loginId: l })) : []),
  isGuest: async (circle, person) => circle === 7n && guests.has(person),
};

async function setup() {
  const db = await testDb();
  const key = testKey();
  const app = buildApi({
    allowedTargets: [],
    requests: {
      db,
      key,
      directory,
      origins: [ORIGIN],
      verify: async (t) => (t.endsWith("-token") ? t.slice(0, -6) : Promise.reject(new Error("bad token"))),
    },
  });
  const as = (who: string) => (method: "GET" | "POST" | "DELETE", url: string, payload?: object) =>
    app.inject({ method, url, payload, headers: { authorization: `Bearer ${who}-token` } });
  // Everyone has a passkey registered through the Society4 login.
  const passkeys: Record<string, TestPasskey> = {};
  for (const name of [...circle7, "eva"]) {
    passkeys[name] = new TestPasskey();
    await db.query("INSERT INTO people (person_id) VALUES ($1)", [name]);
    await db.query("INSERT INTO passkeys (credential_id, person_id, qx, qy) VALUES ($1, $2, $3, $4)", [
      `cred-${name}`,
      name,
      passkeys[name].qx,
      passkeys[name].qy,
    ]);
  }
  /** The helper says "I did it": asks a challenge and signs it with their own passkey. */
  const done = async (who: string, id: string, opts: { passkey?: string; origin?: string } = {}) => {
    const c = await as(who)("POST", `/requests/${id}/done/challenge`);
    if (c.statusCode !== 200) return c;
    const signer = opts.passkey ?? who;
    const assertion = passkeys[signer].assert(c.json().challenge, `cred-${signer}`, opts.origin ?? ORIGIN);
    return as(who)("POST", `/requests/${id}/done`, { challenge: c.json().challenge, assertion, note: "picked up at 16:00" });
  };
  const ask = async (who: string, body: object = {}) => {
    const res = await as(who)("POST", "/requests", { circle: CIRCLE, details: { what: "pick up the kids", day: "2026-12-18" }, ...body });
    return res.json().id as string;
  };
  return { app, db, key, as, ask, done, passkeys };
}

const notes = async (db: Db, who: string, topic: string) =>
  (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM notifications WHERE person_id = $1 AND topic = $2 AND channel = 'push'", [who, topic]))
    .rows[0].n;
const entries = async (db: Db) =>
  (await db.query<{ helper_id: string; helped_id: string; request_hash: string }>("SELECT helper_id, helped_id, request_hash FROM entries ORDER BY id")).rows.map(
    (r) => `${r.helper_id}->${r.helped_id}`,
  );

describe("asking", () => {
  it("only people in the circle can ask, and the rest of the circle hears about it", async () => {
    const { db, as, ask } = await setup();
    expect((await as("eva")("POST", "/requests", { circle: CIRCLE, details: { what: "x" } })).statusCode).toBe(403);
    expect((await as("finn")("POST", "/requests", { circle: CIRCLE, details: { what: "x" } })).statusCode).toBe(403);
    expect((await as("ann")("POST", "/requests", { circle: CIRCLE, details: { what: "x" } }, )).statusCode).toBe(201);
    await ask("ann");
    expect(await notes(db, "bert", "request.new")).toBe(2);
    expect(await notes(db, "ann", "request.new")).toBe(0);
    expect(await notes(db, "eva", "request.new")).toBe(0);
  });

  it("a guest standing in can see requests and help, but not ask", async () => {
    const { as } = await setup();
    const id = (await as("ann")("POST", "/requests", { circle: CIRCLE, details: { what: "Wednesday pickup" } })).json().id;
    guests.add(ids.eva);
    try {
      expect((await as("eva")("GET", `/requests?circle=${CIRCLE}`)).statusCode).toBe(200);
      expect((await as("eva")("POST", "/requests", { circle: CIRCLE, details: { what: "x" } })).statusCode).toBe(403);
      expect((await as("eva")("POST", `/requests/${id}/offer`)).statusCode).toBeLessThan(300);
    } finally {
      guests.delete(ids.eva);
    }
  });

  it("needs a login", async () => {
    const { app } = await setup();
    expect((await app.inject({ method: "GET", url: `/requests?circle=${CIRCLE}` })).statusCode).toBe(401);
    const forged = await app.inject({ method: "GET", url: `/requests?circle=${CIRCLE}`, headers: { authorization: "Bearer forged" } });
    expect(forged.statusCode).toBe(401);
  });

  it("only the circle can see its requests, and the details are stored encrypted", async () => {
    const { db, as, ask } = await setup();
    await ask("ann");
    expect((await as("eva")("GET", `/requests?circle=${CIRCLE}`)).statusCode).toBe(403);
    const list = (await as("bert")("GET", `/requests?circle=${CIRCLE}`)).json().requests;
    expect(list[0]).toMatchObject({ state: "open", askers: ["ann"], details: { what: "pick up the kids" } });
    const { rows } = await db.query<{ details_enc: string }>("SELECT details_enc FROM requests");
    expect(rows[0].details_enc).not.toContain("kids");
  });

  it("the person who asked can cancel, but not after help was logged", async () => {
    const { as, ask, done } = await setup();
    const a = await ask("ann");
    expect((await as("bert")("POST", `/requests/${a}/cancel`)).statusCode).toBe(403);
    expect((await as("ann")("POST", `/requests/${a}/cancel`)).statusCode).toBe(204);
    expect((await as("bert")("POST", `/requests/${a}/offer`)).statusCode).toBe(409);

    const b = await ask("ann");
    await as("bert")("POST", `/requests/${b}/offer`);
    expect((await done("bert", b)).statusCode).toBe(200);
    expect((await as("ann")("POST", `/requests/${b}/cancel`)).statusCode).toBe(409);
  });
});

describe("helping", () => {
  it("one-to-one: a helper takes the request, the person who asked hears it", async () => {
    const { db, as, ask } = await setup();
    const id = await ask("ann");
    expect((await as("ann")("POST", `/requests/${id}/offer`)).statusCode).toBe(409); // not your own request
    expect((await as("eva")("POST", `/requests/${id}/offer`)).statusCode).toBe(403); // not in the circle
    expect((await as("bert")("POST", `/requests/${id}/offer`)).statusCode).toBe(204);
    expect(await notes(db, "ann", "request.accepted")).toBe(1);
    // The one spot is taken.
    expect((await as("cas")("POST", `/requests/${id}/offer`)).statusCode).toBe(409);
  });

  it("the person who asked can say no thanks to a helper, which opens the spot again", async () => {
    const { as, ask } = await setup();
    const id = await ask("ann");
    await as("bert")("POST", `/requests/${id}/offer`);
    expect((await as("cas")("DELETE", `/requests/${id}/helpers/bert`)).statusCode).toBe(403);
    expect((await as("ann")("DELETE", `/requests/${id}/helpers/bert`)).statusCode).toBe(204);
    expect((await as("cas")("POST", `/requests/${id}/offer`)).statusCode).toBe(204);
  });

  it("one-to-many: others join with 'me too', and one helper's help is logged for each of them", async () => {
    const { db, as, ask, done } = await setup();
    const id = await ask("ann");
    expect((await as("cas")("POST", `/requests/${id}/join`)).statusCode).toBe(204);
    expect((await as("eva")("POST", `/requests/${id}/join`)).statusCode).toBe(403);
    await as("bert")("POST", `/requests/${id}/offer`);
    expect((await done("bert", id)).statusCode).toBe(200);
    expect(await entries(db)).toEqual(["2->1", "2->3"]);
    // Everyone who asked is told, so they can object within 7 days if it's not true.
    expect(await notes(db, "ann", "contribution.confirm")).toBe(1);
    expect(await notes(db, "cas", "contribution.confirm")).toBe(1);
  });

  it("many-to-one: several helpers each log their own help; the request is done when all did", async () => {
    const { db, as, ask, done } = await setup();
    const id = await ask("ann", { helpersNeeded: 2, details: { what: "move the couch" } });
    await as("bert")("POST", `/requests/${id}/offer`);
    await as("cas")("POST", `/requests/${id}/offer`);
    await done("bert", id);
    expect((await as("ann")("GET", `/requests?circle=${CIRCLE}`)).json().requests[0].state).toBe("full");
    await done("cas", id);
    expect((await as("ann")("GET", `/requests?circle=${CIRCLE}`)).json().requests[0].state).toBe("done");
    expect(await entries(db)).toEqual(["2->1", "3->1"]);
  });
});

describe("saying 'I did it'", () => {
  it("only a helper who took the request can log help", async () => {
    const { as, ask, done } = await setup();
    const id = await ask("ann");
    expect((await done("cas", id)).statusCode).toBe(403);
    expect((await as("cas")("POST", `/requests/${id}/done`, { challenge: `0x${"11".repeat(32)}`, assertion: {} })).statusCode).toBe(400);
  });

  it("needs the helper's own passkey: someone else's is refused", async () => {
    const { db, as, ask, done } = await setup();
    const id = await ask("ann");
    await as("bert")("POST", `/requests/${id}/offer`);
    expect((await done("bert", id, { passkey: "cas" })).statusCode).toBe(403);
    expect(await entries(db)).toEqual([]);
  });

  it("refuses a signature made on a site that isn't a Society4 app", async () => {
    const { as, ask, done } = await setup();
    const id = await ask("ann");
    await as("bert")("POST", `/requests/${id}/offer`);
    expect((await done("bert", id, { origin: "https://phishing.example" })).statusCode).toBe(403);
  });

  it("works with passkeys made for the shared Society4 domain, from any app on it", async () => {
    const { db, key, as, ask, passkeys } = await setup();
    const id = await ask("ann");
    await as("bert")("POST", `/requests/${id}/offer`);
    const challenge = await doneChallenge(db, "bert", id);
    const origins = ["https://daycare.society4.example"];
    // A passkey for another domain is refused.
    const wrong = passkeys.bert.assert(challenge, "cred-bert", "https://daycare.society4.example", "other.example");
    await expect(markDone(db, key, "bert", id, { challenge, assertion: wrong }, origins, new Date(), "society4.example")).rejects.toThrow();
    const again = await doneChallenge(db, "bert", id);
    const ok = passkeys.bert.assert(again, "cred-bert", "https://daycare.society4.example", "society4.example");
    expect(await markDone(db, key, "bert", id, { challenge: again, assertion: ok }, origins, new Date(), "society4.example")).toHaveLength(1);
  });

  it("a signature works once, and only for 10 minutes", async () => {
    const { db, key, as, ask, passkeys } = await setup();
    const id = await ask("ann");
    await as("bert")("POST", `/requests/${id}/offer`);
    const now = new Date();
    const challenge = await doneChallenge(db, "bert", id, now);
    const assertion = passkeys.bert.assert(challenge, "cred-bert");
    const late = new Date(now.getTime() + CHALLENGE_TTL_MS + 1000);
    await expect(markDone(db, key, "bert", id, { challenge, assertion }, [ORIGIN], late)).rejects.toThrow(/new challenge/);
    const fresh = await doneChallenge(db, "bert", id, now);
    await markDone(db, key, "bert", id, { challenge: fresh, assertion: passkeys.bert.assert(fresh, "cred-bert") }, [ORIGIN], now);
    await expect(
      markDone(db, key, "bert", id, { challenge: fresh, assertion: passkeys.bert.assert(fresh, "cred-bert") }, [ORIGIN], now),
    ).rejects.toThrow();
    expect(await entries(db)).toEqual(["2->1"]);
  });

  it("the entry names the request and keeps the signature as proof (encrypted)", async () => {
    const { db, key, as, ask, done } = await setup();
    const id = await ask("ann");
    await as("bert")("POST", `/requests/${id}/offer`);
    const entryId = (await done("bert", id)).json().entries[0];
    const entry = await getEntry(db, key, entryId);
    const { rows } = await db.query<{ fingerprint: string }>("SELECT fingerprint FROM requests WHERE id = $1", [id]);
    expect(entry?.request).toBe(rows[0].fingerprint);
    expect(entry?.details).toMatchObject({ request: id, signedBy: "cred-bert", note: "picked up at 16:00" });
  });
});

describe("rotations", () => {
  const week = { circle: CIRCLE, details: { what: "Wednesday daycare" }, members: ["ann", "bert", "cas"], everyDays: 7, firstAt: "2026-12-23T13:00:00Z" };

  it("starts only when everyone in it said yes, then creates each turn a week ahead", async () => {
    const { db, key, as } = await setup();
    expect((await as("ann")("POST", "/schedules", { ...week, members: ["ann", "eva"] })).statusCode).toBe(400);
    const id = (await as("ann")("POST", "/schedules", week)).json().id;
    const now = new Date("2026-12-17T12:00:00Z");
    expect(await generateRotations(db, key, now)).toBe(0); // Bert and Cas haven't said yes
    await as("bert")("POST", `/schedules/${id}/agree`);
    expect((await as("dirk")("POST", `/schedules/${id}/agree`)).statusCode).toBe(403); // not in it
    await as("cas")("POST", `/schedules/${id}/agree`);

    expect(await generateRotations(db, key, now)).toBe(1); // 23 Dec is within a week
    expect(await generateRotations(db, key, now)).toBe(0); // not twice
    expect(await generateRotations(db, key, new Date("2026-12-31T12:00:00Z"))).toBe(2); // 30 Dec, 6 Jan

    const list = (await as("ann")("GET", `/requests?circle=${CIRCLE}`)).json().requests.reverse();
    // Each turn someone else hosts; the others are the ones who asked.
    expect(list.map((r: { helpers: { loginId: string }[] }) => r.helpers[0].loginId)).toEqual(["ann", "bert", "cas"]);
    expect(list[1].askers.sort()).toEqual(["ann", "cas"]);
    expect(list[0]).toMatchObject({ rotation: true, state: "full", details: { what: "Wednesday daycare", at: "2026-12-23T13:00:00.000Z" } });
    // Nobody can "me too" into a rotation turn.
    expect((await as("dirk")("POST", `/requests/${list[0].id}/join`)).statusCode).toBe(409);
  });

  it("the host of a turn logs it like any other help", async () => {
    const { db, key, as, done } = await setup();
    const id = (await as("ann")("POST", "/schedules", week)).json().id;
    for (const p of ["bert", "cas"]) await as(p)("POST", `/schedules/${id}/agree`);
    await generateRotations(db, key, new Date("2026-12-17T12:00:00Z"));
    const turn = (await as("ann")("GET", `/requests?circle=${CIRCLE}`)).json().requests[0].id;
    expect((await done("ann", turn)).statusCode).toBe(200);
    expect(await entries(db)).toEqual(["1->2", "1->3"]);
  });

  it("anyone in it can stop it; no new turns are made", async () => {
    const { db, key, as } = await setup();
    const id = (await as("ann")("POST", "/schedules", week)).json().id;
    for (const p of ["bert", "cas"]) await as(p)("POST", `/schedules/${id}/agree`);
    expect((await as("cas")("POST", `/schedules/${id}/stop`)).statusCode).toBe(204);
    expect(await generateRotations(db, key, new Date("2026-12-31T12:00:00Z"))).toBe(0);
  });
});

describe("rotations that count by themselves (app option)", () => {
  const week = { circle: CIRCLE, details: { what: "Wednesday daycare" }, members: ["ann", "bert", "cas"], everyDays: 7, firstAt: "2026-12-23T13:00:00Z" };
  async function started(autoConfirmAfterHours?: number) {
    const s = await setup();
    const id = (await s.as("ann")("POST", "/schedules", { ...week, autoConfirmAfterHours })).json().id;
    for (const p of ["bert", "cas"]) await s.as(p)("POST", `/schedules/${id}/agree`);
    await generateRotations(s.db, s.key, new Date("2026-12-17T12:00:00Z"));
    const turn = (await s.as("ann")("GET", `/requests?circle=${CIRCLE}`)).json().requests[0];
    return { ...s, turn };
  }

  it("is off unless the app switches it on: nothing is logged without the host", async () => {
    const { db, key, turn } = await started();
    expect(turn.countsAutomaticallyAt).toBeNull();
    expect(await autoConfirmDue(db, key, new Date("2027-01-31T00:00:00Z"))).toBe(0);
  });

  it("when on, a turn counts by itself some hours after it, and everyone it was for is told", async () => {
    const { db, key, turn } = await started(24);
    expect(turn.countsAutomaticallyAt).toBe("2026-12-24T13:00:00.000Z");
    expect(await autoConfirmDue(db, key, new Date("2026-12-24T12:59:00Z"))).toBe(0); // not yet
    expect(await autoConfirmDue(db, key, new Date("2026-12-24T13:00:00Z"))).toBe(2);
    expect(await entries(db)).toEqual(["1->2", "1->3"]); // Ann hosted Bert's and Cas's kids
    expect(await notes(db, "bert", "contribution.confirm")).toBe(1);
    expect(await autoConfirmDue(db, key, new Date("2026-12-25T13:00:00Z"))).toBe(0); // only once
  });

  it("the host or anyone it was for can say it didn't happen; then nothing is logged", async () => {
    const { db, key, as, turn } = await started(24);
    expect((await as("dirk")("POST", `/requests/${turn.id}/skip`)).statusCode).toBe(403); // not in it
    expect((await as("cas")("POST", `/requests/${turn.id}/skip`)).statusCode).toBe(204);
    expect(await autoConfirmDue(db, key, new Date("2026-12-31T00:00:00Z"))).toBe(0);
    expect(await entries(db)).toEqual([]);
  });

  it("the host can still confirm it themselves earlier; it's not logged twice", async () => {
    const { db, key, done, turn } = await started(24);
    expect((await done("ann", turn.id)).statusCode).toBe(200);
    expect(await autoConfirmDue(db, key, new Date("2026-12-31T00:00:00Z"))).toBe(0);
    expect(await entries(db)).toEqual(["1->2", "1->3"]);
  });

  it("the waiting time is limited to a week, and only rotation turns can be skipped", async () => {
    const { as, ask } = await setup();
    expect((await as("ann")("POST", "/schedules", { ...week, autoConfirmAfterHours: 24 * 8 })).statusCode).toBe(400);
    const id = await ask("ann");
    expect((await as("ann")("POST", `/requests/${id}/skip`)).statusCode).toBe(409);
  });
});

describe("request fingerprints on-chain", () => {
  it("one fingerprint per window, one leaf per person who asked, matching RequestLog.leaf()", async () => {
    const { db, as, ask } = await setup();
    const a = await ask("ann");
    await as("cas")("POST", `/requests/${a}/join`);
    await ask("bert");
    const batch = await buildRequestBatch(db, new Date(Date.now() + 1000));
    expect(batch?.leafCount).toBe(3);
    expect(await buildRequestBatch(db, new Date(Date.now() + 2000))).toBeUndefined(); // nothing new

    const { rows } = await db.query<{ fingerprint: Hex }>("SELECT fingerprint FROM requests WHERE id = $1", [a]);
    const proof = await requestProofFor(db, rows[0].fingerprint, 3n); // Cas asked too
    expect(StandardMerkleTree.verify(proof!.root, REQUEST_LEAF_TYPES, ["7", "3", rows[0].fingerprint], proof!.proof)).toBe(true);
    // Same leaf as the contract: keccak256(bytes.concat(keccak256(abi.encode(circle, asker, request))))
    const inner = keccak256(encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }, { type: "bytes32" }], [7n, 3n, rows[0].fingerprint]));
    expect(StandardMerkleTree.of([["7", "3", rows[0].fingerprint]], REQUEST_LEAF_TYPES).leafHash(["7", "3", rows[0].fingerprint])).toBe(keccak256(inner));
    // Bert never asked for Ann's request.
    expect(await requestProofFor(db, rows[0].fingerprint, 2n)).toBeUndefined();
  });
});

describe("forgetting", () => {
  it("a deleted account leaves open requests and its login id is wiped", async () => {
    const { db, as, ask } = await setup();
    const open = await ask("ann");
    await as("bert")("POST", `/requests/${open}/offer`);
    await recordEvent(db, { id: "e1", type: "person.deleted", time: 0, realm: "society4", personId: "bert" });
    const { rows } = await db.query("SELECT 1 FROM request_helpers WHERE login_id = 'bert'");
    expect(rows).toHaveLength(0);
    expect((await as("cas")("POST", `/requests/${open}/offer`)).statusCode).toBe(204);

    await recordEvent(db, { id: "e2", type: "person.deleted", time: 0, realm: "society4", personId: "ann" });
    const left = await db.query("SELECT 1 FROM request_askers WHERE login_id = 'ann' UNION ALL SELECT 1 FROM requests WHERE created_by = 'ann'");
    expect(left.rows).toHaveLength(0);
  });
});
