// SPDX-License-Identifier: EUPL-1.2
import { createPublicKey, verify } from "node:crypto";
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildApi } from "../src/api.js";
import { checkSubscribers, deliverDue, MAX_ATTEMPTS, publish, signer, type Subscriber } from "../src/events.js";
import { testDb } from "./helpers.js";

const daycare: Subscriber = { app: "daycare", url: "https://daycare.example.be/society4/events", types: ["person.deleted"] };
const food: Subscriber = { app: "food", url: "https://food.example.be/society4/events", types: ["person.deleted"] };

function recorder(status: (url: string) => number = () => 204) {
  const got: { url: string; body: string; sig: string }[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    got.push({ url, body: init.body as string, sig: (init.headers as Record<string, string>)["society4-event-signature"] });
    return new Response(null, { status: status(url) });
  }) as unknown as typeof fetch;
  return { got, fetchFn };
}

/** What an app does: check the signature with the backbone's public key. */
function appAccepts(jwk: Record<string, string>, sig: string, body: string) {
  const m = /^t=(\d+),kid=([\w-]+),ed25519=([\w-]+)$/.exec(sig);
  if (!m) return false;
  const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: jwk.x }, format: "jwk" });
  return verify(null, Buffer.from(`${m[1]}.${body}`), key, Buffer.from(m[3], "base64url"));
}

describe("the shared event channel", () => {
  it("sends each event to every app that listens for it, signed by the backbone", async () => {
    const db = await testDb();
    const key = signer();
    await publish(db, [daycare, food], "person.deleted", { personId: "p1" });
    const { got, fetchFn } = recorder();
    expect(await deliverDue(db, [daycare, food], key, fetchFn)).toBe(2);
    expect(got.map((g) => g.url).sort()).toEqual([daycare.url, food.url].sort());
    const msg = JSON.parse(got[0].body);
    expect(msg).toMatchObject({ type: "person.deleted", data: { personId: "p1" } });
    expect(appAccepts(key.publicJwk(), got[0].sig, got[0].body)).toBe(true);
    // A changed message fails the check.
    expect(appAccepts(key.publicJwk(), got[0].sig, got[0].body.replace("p1", "p2"))).toBe(false);
    // Delivered events aren't sent again.
    expect(await deliverDue(db, [daycare, food], key, fetchFn)).toBe(0);
  });

  it("keeps trying an app that is down, with growing pauses, and stops after about 3 days", async () => {
    const db = await testDb();
    const key = signer();
    await publish(db, [daycare], "person.deleted", { personId: "p1" });
    const { got, fetchFn } = recorder(() => 503);
    let now = new Date("2027-01-01T00:00:00Z");
    await deliverDue(db, [daycare], key, fetchFn, now);
    // Not retried right away...
    await deliverDue(db, [daycare], key, fetchFn, new Date(now.getTime() + 30_000));
    expect(got).toHaveLength(1);
    // ...but after the pause.
    now = new Date(now.getTime() + 61_000);
    await deliverDue(db, [daycare], key, fetchFn, now);
    expect(got).toHaveLength(2);
    for (let i = 0; i < 40; i++) {
      now = new Date(now.getTime() + 6 * 3600_000);
      await deliverDue(db, [daycare], key, fetchFn, now);
    }
    expect(got).toHaveLength(MAX_ATTEMPTS);
    const { rows } = await db.query<{ gave_up_at: Date | null }>("SELECT gave_up_at FROM deliveries");
    expect(rows[0].gave_up_at).not.toBeNull();
  });

  it("one app being down doesn't hold up the others", async () => {
    const db = await testDb();
    await publish(db, [daycare, food], "person.deleted", { personId: "p1" });
    const { fetchFn } = recorder((url) => (url === daycare.url ? 500 : 204));
    expect(await deliverDue(db, [daycare, food], signer(), fetchFn)).toBe(1);
  });

  it("only accepts apps with https addresses and known event types", () => {
    expect(checkSubscribers([daycare], { production: true })).toHaveLength(1);
    expect(() => checkSubscribers([{ ...daycare, url: "http://daycare.example.be/e" }], { production: true })).toThrow(/https/);
    expect(() => checkSubscribers([{ ...daycare, url: "http://localhost:3000/e" }], { production: true })).toThrow(/https/);
    expect(checkSubscribers([{ ...daycare, url: "http://localhost:3000/e" }], { production: false })).toHaveLength(1);
    expect(() => checkSubscribers([{ ...daycare, types: ["anything"] }], { production: true })).toThrow(/types/);
  });

  it("publishes the public key apps use to check messages", async () => {
    const key = signer();
    const res = await buildApi({ allowedTargets: [], events: { subscribers: [], signer: key } }).inject({ url: "/events/public-key" });
    expect(res.json().keys[0]).toMatchObject({ kty: "OKP", crv: "Ed25519", x: key.publicJwk().x });
  });

  it("when someone deletes their account at the login, every app is told", async () => {
    const db = await testDb();
    const SECRET = "test-secret-test-secret-test-secret-1";
    const app = buildApi({ allowedTargets: [], loginEvents: { db, secret: SECRET }, events: { subscribers: [daycare], signer: signer() } });
    const body = JSON.stringify({ id: "e1", type: "person.deleted", time: 1, realm: "society4", personId: "p9" });
    const t = Math.floor(Date.now() / 1000);
    const sig = `t=${t},v1=${createHmac("sha256", SECRET).update(`${t}.${body}`).digest("hex")}`;
    await app.inject({ method: "POST", url: "/login-events", headers: { "content-type": "application/json", "society4-signature": sig }, payload: body });
    const { got, fetchFn } = recorder();
    await deliverDue(db, [daycare], signer(), fetchFn);
    expect(JSON.parse(got[0].body)).toMatchObject({ type: "person.deleted", data: { personId: "p9" } });
  });
});
