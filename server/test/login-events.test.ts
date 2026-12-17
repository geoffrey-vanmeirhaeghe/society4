// SPDX-License-Identifier: EUPL-1.2
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildApi } from "../src/api.js";
import { createPendingWallets, keycloakAdmin, verifySignature } from "../src/login-events.js";
import { testDb } from "./helpers.js";

const SECRET = "test-secret-test-secret-test-secret-1";
const X = ("0x" + "11".repeat(32)) as `0x${string}`;
const Y = ("0x" + "22".repeat(32)) as `0x${string}`;
const X2 = ("0x" + "33".repeat(32)) as `0x${string}`;
const WALLET = "0x2222222222222222222222222222222222222222" as const;

const sign = (body: string, t = Math.floor(Date.now() / 1000), secret = SECRET) =>
  `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;

const registered = (id: string, personId = "p1") => ({ id, type: "person.registered", time: 1, realm: "society4", personId, email: "a@b.be" });
const passkey = (id: string, personId = "p1", credentialId = "cred-1", x = X) => ({
  id, type: "passkey.added", time: 1, realm: "society4", personId, passkey: { credentialId, x, y: Y },
});
const deleted = (id: string, personId = "p1") => ({ id, type: "person.deleted", time: 1, realm: "society4", personId });

async function setup() {
  const db = await testDb();
  const app = buildApi({ allowedTargets: [], loginEvents: { db, secret: SECRET } });
  const send = (event: object, signature?: string) => {
    const body = JSON.stringify(event);
    return app.inject({
      method: "POST",
      url: "/login-events",
      headers: { "content-type": "application/json", "society4-signature": signature ?? sign(body) },
      payload: body,
    });
  };
  const made: string[] = [];
  const chain = { createWallet: async (qx: string) => (made.push(qx), WALLET) };
  const synced: [string, string][] = [];
  const login = { setIdentity: async (p: string, w: string) => void synced.push([p, w]), contact: async () => undefined };
  return { db, send, chain, made, login, synced };
}

describe("messages from the Society4 login", () => {
  it("only accepts messages signed by the login, and not old ones", () => {
    const body = '{"id":"1"}';
    expect(verifySignature(SECRET, sign(body), body)).toBe(true);
    expect(verifySignature(SECRET, sign(body, undefined, "another-secret-another-secret-12345"), body)).toBe(false);
    expect(verifySignature(SECRET, sign(body), '{"id":"2"}')).toBe(false);
    expect(verifySignature(SECRET, sign(body, Math.floor(Date.now() / 1000) - 600), body)).toBe(false);
    expect(verifySignature(SECRET, undefined, body)).toBe(false);
  });

  it("refuses an unsigned or forged message, and stores nothing", async () => {
    const { send, db } = await setup();
    expect((await send(registered("e1"), "t=1,v1=" + "0".repeat(64))).statusCode).toBe(401);
    expect((await db.query("SELECT * FROM people")).rows).toHaveLength(0);
  });

  it("refuses messages with the wrong shape", async () => {
    const { send } = await setup();
    expect((await send({ id: "e1", type: "something.else", time: 1, realm: "r", personId: "p" })).statusCode).toBe(400);
    expect((await send(passkey("e2", "p1", "c", "0x1234" as never))).statusCode).toBe(400);
  });

  it("makes the wallet from the person's first passkey, and puts it in their login profile", async () => {
    const { send, db, chain, made, login, synced } = await setup();
    expect((await send(registered("e1"))).statusCode).toBe(204);
    expect((await send(passkey("e2"))).statusCode).toBe(204);
    expect(await createPendingWallets(db, chain, login)).toBe(1);
    expect(made).toEqual([X]);
    expect(synced).toEqual([["p1", WALLET]]);
    // A second passkey doesn't make a second wallet.
    await send(passkey("e3", "p1", "cred-2", X2));
    expect(await createPendingWallets(db, chain, login)).toBe(0);
    expect(made).toEqual([X]);
    expect(synced).toHaveLength(1);
  });

  it("doesn't keep the email address", async () => {
    const { send, db } = await setup();
    await send(registered("e1"));
    const dump = JSON.stringify((await db.query("SELECT * FROM people")).rows);
    expect(dump).not.toContain("a@b.be");
  });

  it("handles a repeated message only once", async () => {
    const { send, db, chain, made } = await setup();
    await send(passkey("e1"));
    await send(passkey("e1"));
    await createPendingWallets(db, chain);
    expect(made).toHaveLength(1);
    expect((await db.query("SELECT * FROM login_events")).rows).toHaveLength(1);
  });

  it("keeps trying when the chain or the login is briefly unavailable", async () => {
    const { send, db, chain, made, synced, login } = await setup();
    await send(passkey("e1"));
    const quiet = { warn: () => {} };
    expect(await createPendingWallets(db, { createWallet: async () => { throw new Error("rpc down"); } }, login, quiet)).toBe(0);
    await createPendingWallets(db, chain, { setIdentity: async () => { throw new Error("login down"); } }, quiet);
    expect(synced).toHaveLength(0);
    await createPendingWallets(db, chain, login, quiet);
    expect(made).toHaveLength(1);
    expect(synced).toEqual([["p1", WALLET]]);
  });

  it("forgets the person when they delete their account", async () => {
    const { send, db } = await setup();
    await send(passkey("e1"));
    await send(deleted("e2"));
    expect((await db.query("SELECT * FROM people")).rows).toHaveLength(0);
    expect((await db.query("SELECT * FROM passkeys")).rows).toHaveLength(0);
  });

  it("is switched off on app servers (no secret, no endpoint)", async () => {
    const res = await buildApi({ allowedTargets: [] }).inject({ method: "POST", url: "/login-events", payload: {} });
    expect(res.statusCode).toBe(404);
  });

  it("writes the identity into the login with the backbone's own account, keeping other profile fields", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fake = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith("/token")) return Response.json({ access_token: "tok", expires_in: 300 });
      if (!init?.method) return Response.json({ id: "p1", firstName: "Ann", attributes: { contactPreference: ["push"] } });
      return new Response(null, { status: 204 });
    }) as typeof fetch;
    const admin = keycloakAdmin({ url: "http://login", realm: "society4", clientId: "society4-backbone", clientSecret: "s" }, fake);
    await admin.setIdentity("p1", WALLET);
    const put = calls.find((c) => c.init?.method === "PUT")!;
    expect(put.url).toBe("http://login/admin/realms/society4/users/p1");
    expect(JSON.parse(put.init!.body as string)).toEqual({
      id: "p1",
      firstName: "Ann",
      attributes: { contactPreference: ["push"], society4Identity: [WALLET] },
    });
    expect((put.init!.headers as Record<string, string>).Authorization).toBe("Bearer tok");
  });
});
