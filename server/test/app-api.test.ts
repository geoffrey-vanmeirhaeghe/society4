// SPDX-License-Identifier: EUPL-1.2
import { describe, expect, it } from "vitest";
import { buildApi } from "../src/api.js";
import { testDb } from "./helpers.js";

const ADMIN_KEY = "admin-key-admin-key-admin-key-admin-key";
const fp = (n: number) => "0x" + n.toString(16).padStart(64, "0");

/** A login token stand-in: "<person>@<client>". The real check is in people-verify.test.ts. */
const verifyFor = async (token: string, client: string) => {
  const [person, madeFor] = token.split("@");
  if (madeFor !== client) throw new Error("token made for another app");
  return person;
};

async function setup() {
  const db = await testDb();
  const resets: string[] = [];
  const api = buildApi({
    apps: { db, verifyFor },
    admin: { db, key: ADMIN_KEY, login: { resetAccount: async (p) => (resets.push(p), true) } },
  });
  const call = (method: "GET" | "POST" | "PUT", url: string, key?: string, payload?: object) =>
    api.inject({ method, url, payload, headers: key ? { authorization: `Bearer ${key}` } : {} });
  const register = async (loginClient: string) => {
    const res = await call("POST", "/apps", undefined, { name: loginClient, team: "Team", codeUrl: `https://code.example/${loginClient}`, loginClient });
    expect(res.statusCode).toBe(201);
    return res.json() as { app: string; key: string };
  };
  /** Ann, Bert and Cas log in to the app; returns their numbers. */
  const people = async (key: string, client: string, names = ["ann", "bert", "cas"]) => {
    const out: Record<string, string> = {};
    for (const n of names) out[n] = (await call("POST", "/app/people", key, { token: `${n}@${client}` })).json().number;
    return out;
  };
  return { db, call, register, people, resets };
}

describe("apps", () => {
  it("register freely and get a key that only works for them", async () => {
    const { call, register } = await setup();
    const { app, key } = await register("daycare");
    expect(app).toBe("1");
    expect(key).toMatch(/^s4app_1_/);
    expect((await call("POST", "/app/circles", undefined, {})).statusCode).toBe(401);
    expect((await call("POST", "/app/circles", key.slice(0, -1) + (key.endsWith("A") ? "B" : "A"), {})).statusCode).toBe(401);
    // One app per login client.
    expect((await call("POST", "/apps", undefined, { name: "x", team: "x", codeUrl: "https://x.example", loginClient: "daycare" })).statusCode).toBe(409);
    expect((await call("POST", "/apps", undefined, { name: "x", team: "x", codeUrl: "http://x.example", loginClient: "x" })).statusCode).toBe(400);
  });

  it("learn a person's number only from a login token made for them", async () => {
    const { call, register } = await setup();
    const { key } = await register("daycare");
    const ann = await call("POST", "/app/people", key, { token: "ann@daycare" });
    expect(ann.json()).toEqual({ number: "1" });
    expect((await call("POST", "/app/people", key, { token: "bert@food" })).statusCode).toBe(403);
    // The same person in another app keeps the same number.
    const food = await register("food");
    expect((await call("POST", "/app/people", food.key, { token: "ann@food" })).json()).toEqual({ number: "1" });
  });
});

describe("circles", () => {
  it("are made and updated by their app, with people who logged in to it", async () => {
    const { db, call, register, people } = await setup();
    const { key } = await register("daycare");
    const p = await people(key, "daycare");
    const made = await call("POST", "/app/circles", key, { agreement: fp(1), members: [p.ann, p.bert], guests: [p.cas] });
    expect(made.statusCode).toBe(201);
    const circle = made.json().circle;
    expect((await call("PUT", `/app/circles/${circle}`, key, { agreement: fp(2), members: [p.ann, p.bert, p.cas] })).statusCode).toBe(200);
    const { rows } = await db.query("SELECT agreement, members, guests FROM circle_updates ORDER BY id");
    expect(rows).toEqual([
      { agreement: fp(1), members: [p.ann, p.bert], guests: [p.cas] },
      { agreement: fp(2), members: [p.ann, p.bert, p.cas], guests: [] },
    ]);
  });

  it("can't name people who never logged in to the app", async () => {
    const { call, register, people } = await setup();
    const daycare = await register("daycare");
    const food = await register("food");
    await people(daycare.key, "daycare", ["ann"]);
    const dirk = (await people(food.key, "food", ["dirk"])).dirk;
    const res = await call("POST", "/app/circles", daycare.key, { agreement: fp(1), members: ["1", dirk] });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toContain(dirk);
  });

  it("belong to the app that made them", async () => {
    const { call, register, people } = await setup();
    const daycare = await register("daycare");
    const food = await register("food");
    const ann = (await people(daycare.key, "daycare", ["ann"])).ann;
    await people(food.key, "food", ["ann"]);
    const circle = (await call("POST", "/app/circles", daycare.key, { agreement: fp(1), members: [ann] })).json().circle;
    expect((await call("PUT", `/app/circles/${circle}`, food.key, { agreement: fp(9), members: [ann] })).statusCode).toBe(404);
    expect((await call("POST", "/app/contributions", food.key, { circle, at: new Date().toISOString(), requestors: [ann], contributors: [ann] })).statusCode).toBe(404);
  });

  it("refuse nonsense: bad fingerprint, someone twice, member and guest at once", async () => {
    const { call, register, people } = await setup();
    const { key } = await register("daycare");
    const p = await people(key, "daycare");
    for (const body of [
      { agreement: "0x12", members: [p.ann] },
      { agreement: fp(1), members: [p.ann, p.ann] },
      { agreement: fp(1), members: [p.ann], guests: [p.ann] },
      { agreement: fp(1), members: ["0"] },
    ]) {
      expect((await call("POST", "/app/circles", key, body)).statusCode).toBe(400);
    }
  });
});

describe("contribution objects", () => {
  async function circleSetup() {
    const s = await setup();
    const { key } = await s.register("daycare");
    const p = await s.people(key, "daycare", ["ann", "bert", "cas", "dirk"]);
    const circle = (await s.call("POST", "/app/circles", key, { agreement: fp(1), members: [p.ann, p.bert], guests: [p.cas] })).json().circle;
    const send = (body: object) => s.call("POST", "/app/contributions", key, { circle, at: new Date().toISOString(), ...body });
    return { ...s, key, p, circle, send };
  }

  it("are taken with who asked, who helped and the split, and give a receipt", async () => {
    const { call, key, p, send } = await circleSetup();
    const res = await send({ requestors: [p.ann], contributors: [p.bert, p.cas], split: [7500, 2500], ref: fp(5) });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ id: "1" });
    expect((await call("GET", "/app/contributions/1", key)).json()).toEqual({ batch: null, tx: null, onChain: false });
    // One helper needs no split.
    expect((await send({ requestors: [p.ann, p.bert], contributors: [p.cas] })).statusCode).toBe(201);
    // Someone may ask and help in the same object (a rotation host whose own child is there too).
    expect((await send({ requestors: [p.ann, p.bert], contributors: [p.ann] })).statusCode).toBe(201);
  });

  it("only name people in the circle (members or guests)", async () => {
    const { p, send } = await circleSetup();
    const res = await send({ requestors: [p.ann], contributors: [p.dirk] });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain(p.dirk);
  });

  it("refuse a split that doesn't add up, and help in the future", async () => {
    const { p, send } = await circleSetup();
    expect((await send({ requestors: [p.ann], contributors: [p.bert, p.cas], split: [5000, 4000] })).statusCode).toBe(400);
    expect((await send({ requestors: [p.ann], contributors: [p.bert, p.cas] })).statusCode).toBe(400);
    expect((await send({ requestors: [], contributors: [p.bert] })).statusCode).toBe(400);
    expect((await send({ requestors: [p.ann], contributors: [p.bert], at: new Date(Date.now() + 3_600_000).toISOString() })).statusCode).toBe(400);
  });

  it("can't be read by another app", async () => {
    const { call, register, p, send } = await circleSetup();
    await send({ requestors: [p.ann], contributors: [p.bert] });
    const food = await register("food");
    expect((await call("GET", "/app/contributions/1", food.key)).statusCode).toBe(404);
  });
});

describe("the admin page", () => {
  it("needs the admin key", async () => {
    const { call } = await setup();
    expect((await call("GET", "/admin")).statusCode).toBe(200);
    expect((await call("GET", "/admin/api/apps")).statusCode).toBe(401);
    expect((await call("GET", "/admin/api/apps", "wrong")).statusCode).toBe(401);
    expect((await call("GET", "/admin/api/apps", ADMIN_KEY)).statusCode).toBe(200);
  });

  it("lists new apps with what they sent, and marks them reviewed", async () => {
    const { call, register, people } = await setup();
    const { key } = await register("daycare");
    const p = await people(key, "daycare", ["ann", "bert"]);
    const circle = (await call("POST", "/app/circles", key, { agreement: fp(1), members: [p.ann, p.bert] })).json().circle;
    await call("POST", "/app/contributions", key, { circle, at: new Date().toISOString(), requestors: [p.ann], contributors: [p.bert] });
    const [app] = (await call("GET", "/admin/api/apps", ADMIN_KEY)).json().apps;
    expect(app).toMatchObject({ id: "1", name: "daycare", codeUrl: "https://code.example/daycare", people: 2, circles: 1, contributions: 1, reviewedAt: null, paused: false });
    expect((await call("POST", "/admin/api/apps/1/reviewed", ADMIN_KEY)).statusCode).toBe(204);
    expect((await call("GET", "/admin/api/apps", ADMIN_KEY)).json().apps[0].reviewedAt).not.toBeNull();
  });

  it("pauses an app at once, and resumes it", async () => {
    const { call, register } = await setup();
    const { key } = await register("daycare");
    expect((await call("POST", "/admin/api/apps/1/pause", ADMIN_KEY, { paused: true })).statusCode).toBe(204);
    expect((await call("POST", "/app/people", key, { token: "ann@daycare" })).statusCode).toBe(403);
    await call("POST", "/admin/api/apps/1/pause", ADMIN_KEY, { paused: false });
    expect((await call("POST", "/app/people", key, { token: "ann@daycare" })).statusCode).toBe(200);
  });

  it("gives an app a new key; the old one stops", async () => {
    const { call, register } = await setup();
    const { key } = await register("daycare");
    const fresh = (await call("POST", "/admin/api/apps/1/new-key", ADMIN_KEY)).json().key;
    expect((await call("POST", "/app/people", key, { token: "ann@daycare" })).statusCode).toBe(401);
    expect((await call("POST", "/app/people", fresh, { token: "ann@daycare" })).statusCode).toBe(200);
  });

  it("resets an account by Society4 number", async () => {
    const { call, register, people, resets } = await setup();
    const { key } = await register("daycare");
    const { ann } = await people(key, "daycare", ["ann"]);
    expect((await call("POST", `/admin/api/people/${ann}/reset`, ADMIN_KEY)).statusCode).toBe(204);
    expect(resets).toEqual(["ann"]);
    expect((await call("POST", "/admin/api/people/99/reset", ADMIN_KEY)).statusCode).toBe(404);
  });

  it("never puts what apps sent into the page as HTML", async () => {
    const { call } = await setup();
    const page = (await call("GET", "/admin")).body;
    expect(page).not.toContain("innerHTML");
    expect(page).toContain("textContent");
  });
});
