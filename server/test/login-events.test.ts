// SPDX-License-Identifier: EUPL-1.2
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildApi } from "../src/api.js";
import { keycloakAdmin, verifySignature } from "../src/login-events.js";
import { linkPerson, registerApp } from "../src/intake.js";
import { testDb } from "./helpers.js";

const SECRET = "test-secret-test-secret-test-secret-1";
const X = ("0x" + "11".repeat(32)) as `0x${string}`;
const Y = ("0x" + "22".repeat(32)) as `0x${string}`;

const sign = (body: string, t = Math.floor(Date.now() / 1000), secret = SECRET) =>
  `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;

const registered = (id: string, personId = "p1") => ({ id, type: "person.registered", time: 1, realm: "society4", personId, email: "a@b.be" });
const passkey = (id: string, personId = "p1", credentialId = "cred-1", x = X) => ({
  id, type: "passkey.added", time: 1, realm: "society4", personId, passkey: { credentialId, x, y: Y },
});
const deleted = (id: string, personId = "p1") => ({ id, type: "person.deleted", time: 1, realm: "society4", personId });

async function setup() {
  const db = await testDb();
  const app = buildApi({ loginEvents: { db, secret: SECRET } });
  const send = (event: object, signature?: string) => {
    const body = JSON.stringify(event);
    return app.inject({
      method: "POST",
      url: "/login-events",
      headers: { "content-type": "application/json", "society4-signature": signature ?? sign(body) },
      payload: body,
    });
  };
  return { db, send };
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

  it("gives a new person their Society4 number, and ignores passkeys (no wallets in phase 1)", async () => {
    const { send, db } = await setup();
    expect((await send(registered("e1"))).statusCode).toBe(204);
    expect((await send(registered("e2", "p2"))).statusCode).toBe(204);
    expect((await send(passkey("e3"))).statusCode).toBe(204);
    const { rows } = await db.query<{ login_id: string; number: string }>("SELECT login_id, number::text FROM people ORDER BY number");
    expect(rows.map((r) => [r.login_id, r.number])).toEqual([["p1", "1"], ["p2", "2"]]);
  });

  it("doesn't keep the email address", async () => {
    const { send, db } = await setup();
    await send(registered("e1"));
    const dump = JSON.stringify((await db.query("SELECT * FROM people")).rows);
    expect(dump).not.toContain("a@b.be");
  });

  it("handles a repeated message only once", async () => {
    const { send, db } = await setup();
    await send(registered("e1"));
    await send(registered("e1", "p2"));
    expect((await db.query("SELECT * FROM people")).rows).toHaveLength(1);
    expect((await db.query("SELECT * FROM login_events")).rows).toHaveLength(1);
  });

  it("deletes the link between the person and their number when they delete their account", async () => {
    const { send, db } = await setup();
    await send(registered("e1"));
    const { id } = await registerApp(db, { name: "Daycare", team: "T", codeUrl: "https://x.example/code", loginClient: "daycare" });
    await linkPerson(db, id, "p1");
    await send(deleted("e2"));
    expect((await db.query("SELECT * FROM people")).rows).toHaveLength(0);
    expect((await db.query("SELECT * FROM app_people")).rows).toHaveLength(0);
    // Signing up again gives a new number: nothing links the two.
    await send(registered("e3"));
    expect((await db.query<{ number: string }>("SELECT number::text FROM people")).rows[0].number).toBe("2");
  });

  it("is switched off on app servers (no secret, no endpoint)", async () => {
    const res = await buildApi({}).inject({ method: "POST", url: "/login-events", payload: {} });
    expect(res.statusCode).toBe(404);
  });

  it("resets an account at the login: passkeys removed, logged out, email to make a new one", async () => {
    const calls: { url: string; method: string; body?: string }[] = [];
    const fake = (async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET", body: init?.body as string | undefined });
      if (url.endsWith("/token")) return Response.json({ access_token: "tok", expires_in: 300 });
      if (url.endsWith("/credentials")) return Response.json([{ id: "c1", type: "webauthn-passwordless" }, { id: "c2", type: "otp" }]);
      return new Response(null, { status: 204 });
    }) as typeof fetch;
    const admin = keycloakAdmin({ url: "http://login", realm: "society4", clientId: "society4-backbone", clientSecret: "s" }, fake);
    expect(await admin.resetAccount("p1")).toBe(true);
    const user = "http://login/admin/realms/society4/users/p1";
    expect(calls.slice(1).map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${user}/credentials`,
      `DELETE ${user}/credentials/c1`,
      `POST ${user}/logout`,
      `PUT ${user}/execute-actions-email?lifespan=86400`,
    ]);
    expect(JSON.parse(calls.at(-1)!.body!)).toEqual(["webauthn-register-passwordless"]);
  });
});
