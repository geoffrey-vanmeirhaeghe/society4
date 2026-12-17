// SPDX-License-Identifier: EUPL-1.2
import { describe, expect, it } from "vitest";
import { buildApi } from "../src/api.js";
import { emailText, forgetPerson, notify, PUSH_TEXT, sendDue, setPrefs, type Device, type PushResult, type Senders } from "../src/notifications.js";
import { testDb } from "./helpers.js";

const web = { kind: "web", address: "https://push.example/abc", keys: { p256dh: "k", auth: "a" } };
const phone = { kind: "expo", address: "ExponentPushToken[xyz]" };

function fakeSenders(opts: { push?: (d: Device) => PushResult; email?: string; locale?: string; failEmail?: boolean } = {}) {
  const pushes: { device: Device; text: { title: string; body: string } }[] = [];
  const emails: { to: string; subject: string; text: string }[] = [];
  const senders: Senders = {
    push: async (device, text) => (pushes.push({ device, text }), opts.push?.(device) ?? "ok"),
    email: async (to, subject, text) => {
      if (opts.failEmail) throw new Error("smtp down");
      emails.push({ to, subject, text });
    },
    contact: async () => ({ email: opts.email ?? "ann@example.be", locale: opts.locale ?? "nl" }),
  };
  return { senders, pushes, emails };
}

async function setup() {
  const db = await testDb();
  const app = buildApi({ allowedTargets: [], people: { db, verify: async (t) => (t === "ann-token" ? "ann" : Promise.reject(new Error("bad"))) } });
  const as = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object, token = "ann-token") =>
    app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } });
  return { db, as };
}

describe("notifications", () => {
  it("only the logged-in person can register their devices and choose", async () => {
    const { as } = await setup();
    expect((await as("POST", "/me/devices", web, "forged")).statusCode).toBe(401);
    expect((await as("GET", "/me/notifications", undefined, "forged")).statusCode).toBe(401);
    expect((await as("POST", "/me/devices", web)).statusCode).toBe(204);
    expect((await as("POST", "/me/devices", { kind: "web", address: "http://insecure" })).statusCode).toBe(400);
  });

  it("everyday things: push by default, no email unless the person wants it", async () => {
    const { db, as } = await setup();
    expect((await as("GET", "/me/notifications")).json()).toMatchObject({ push: true, email: false });
    expect(await notify(db, "ann", "request.new")).toEqual(["push"]);
    await as("PUT", "/me/notifications", { email: true });
    expect(await notify(db, "ann", "request.new")).toEqual(["push", "email"]);
    await as("PUT", "/me/notifications", { push: false, email: false });
    expect(await notify(db, "ann", "request.new")).toEqual([]);
  });

  it("security messages always go out by push and email, whatever the choices", async () => {
    const { db } = await setup();
    await setPrefs(db, "ann", { push: false, email: false });
    expect(await notify(db, "ann", "recovery.started")).toEqual(["push", "email"]);
  });

  it("a push says nothing about what happened, in the person's language", async () => {
    const { db, as } = await setup();
    await as("POST", "/me/devices", web);
    await as("POST", "/me/devices", phone);
    await notify(db, "ann", "recovery.started");
    const { senders, pushes } = fakeSenders({ locale: "fr" });
    await sendDue(db, senders);
    expect(pushes).toHaveLength(2);
    for (const p of pushes) expect(p.text).toEqual(PUSH_TEXT.fr);
    expect(JSON.stringify(pushes)).not.toMatch(/recover|récup/i);
  });

  it("emails go to the address the login has right now, in the person's language", async () => {
    const { db } = await setup();
    await notify(db, "ann", "recovery.started");
    const { senders, emails } = fakeSenders({ email: "ann@new.be", locale: "de" });
    await sendDue(db, senders);
    expect(emails).toEqual([{ to: "ann@new.be", ...emailText("recovery.started", "de") }]);
    // The backbone itself never stored the address.
    const dump = JSON.stringify([(await db.query("SELECT * FROM notifications")).rows, (await db.query("SELECT * FROM devices")).rows]);
    expect(dump).not.toContain("ann@new.be");
  });

  it("forgets a phone that no longer accepts pushes", async () => {
    const { db, as } = await setup();
    await as("POST", "/me/devices", phone);
    await notify(db, "ann", "request.new");
    await sendDue(db, fakeSenders({ push: () => "gone" }).senders);
    expect((await db.query("SELECT * FROM devices")).rows).toHaveLength(0);
  });

  it("retries when email is briefly down", async () => {
    const { db } = await setup();
    await notify(db, "ann", "fraud.ruling");
    const now = new Date("2027-01-01T00:00:00Z");
    await sendDue(db, fakeSenders({ failEmail: true }).senders, now);
    const ok = fakeSenders();
    await sendDue(db, ok.senders, new Date(now.getTime() + 61_000));
    expect(ok.emails).toHaveLength(1);
  });

  it("forgets devices and choices when the person deletes their account", async () => {
    const { db, as } = await setup();
    await as("POST", "/me/devices", phone);
    await as("PUT", "/me/notifications", { email: true });
    await notify(db, "ann", "request.new");
    await forgetPerson(db, "ann");
    for (const t of ["devices", "notification_prefs", "notifications"]) {
      expect((await db.query(`SELECT * FROM ${t}`)).rows).toHaveLength(0);
    }
  });
});
