// SPDX-License-Identifier: EUPL-1.2
import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import { checkSignature, receiveEvents } from "../src/events.ts";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const keys = new Map<string, KeyObject>([["k1", publicKey]]);
const other = generateKeyPairSync("ed25519").privateKey;

function signed(body: string, opts: { key?: KeyObject; t?: number; kid?: string } = {}) {
  const t = opts.t ?? Math.floor(Date.now() / 1000);
  return `t=${t},kid=${opts.kid ?? "k1"},ed25519=${sign(null, Buffer.from(`${t}.${body}`), opts.key ?? privateKey).toString("base64url")}`;
}

function setup() {
  const forgotten: string[] = [];
  const seen = new Set<string>();
  const app = Fastify();
  receiveEvents(app, keys, {
    personDeleted: async (id) => void forgotten.push(id),
    seen: async (id) => seen.has(id),
    markSeen: async (id) => void seen.add(id),
  });
  const send = (event: object, sig?: string) => {
    const body = JSON.stringify(event);
    return app.inject({ method: "POST", url: "/society4/events", headers: { "content-type": "application/json", "society4-event-signature": sig ?? signed(body) }, payload: body });
  };
  return { forgotten, send };
}

const deleted = { id: "1", type: "person.deleted", time: "2027-01-01T00:00:00Z", data: { personId: "person-42" } };

describe("events from the Society4 backbone", () => {
  it("forgets a person when the backbone says they deleted their account", async () => {
    const { forgotten, send } = setup();
    expect((await send(deleted)).statusCode).toBe(204);
    expect(forgotten).toEqual(["person-42"]);
  });

  it("refuses messages not signed by the backbone, changed on the way, or old", async () => {
    const { forgotten, send } = setup();
    const body = JSON.stringify(deleted);
    expect((await send(deleted, signed(body, { key: other }))).statusCode).toBe(401);
    expect((await send({ ...deleted, data: { personId: "someone-else" } }, signed(body))).statusCode).toBe(401);
    expect(checkSignature(keys, signed(body, { t: Math.floor(Date.now() / 1000) - 600 }), body)).toBe(false);
    expect(checkSignature(keys, signed(body, { kid: "unknown" }), body)).toBe(false);
    expect(forgotten).toEqual([]);
  });

  it("handles a repeated event once, and ignores types it doesn't know", async () => {
    const { forgotten, send } = setup();
    await send(deleted);
    await send(deleted);
    expect(forgotten).toHaveLength(1);
    expect((await send({ id: "2", type: "something.new", time: "", data: {} })).statusCode).toBe(204);
  });
});
