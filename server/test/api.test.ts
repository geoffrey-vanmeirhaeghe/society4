import { describe, expect, it } from "vitest";
import { buildApi } from "../src/api.js";
import { toFunctionSelector } from "viem";

const IDENTITY = "0x1111111111111111111111111111111111111111";
const WALLET = "0x2222222222222222222222222222222222222222";
const OTHER = "0x3333333333333333333333333333333333333333";
const h32 = "0x" + "11".repeat(32);

function stubChain() {
  const calls: string[] = [];
  return {
    calls,
    chain: {
      createWallet: async () => (calls.push("createWallet"), WALLET as `0x${string}`),
      challengeFor: async () => (calls.push("challengeFor"), h32 as `0x${string}`),
      relay: async () => (calls.push("relay"), ("0x" + "ab".repeat(32)) as `0x${string}`),
    },
  };
}

const action = (target: string) => ({ wallet: WALLET, target, data: "0x1234", deadline: "1900000000" });
const auth = { r: h32, s: h32, challengeIndex: "23", typeIndex: "1", authenticatorData: "0x00", clientDataJSON: "{}" };

describe("api", () => {
  it("creates a wallet for a passkey", async () => {
    const { chain } = stubChain();
    const res = await buildApi({ chain, allowedTargets: [IDENTITY] }).inject({
      method: "POST",
      url: "/wallets",
      payload: { qx: h32, qy: h32 },
    });
    expect(res.json()).toEqual({ wallet: WALLET });
  });

  it("relays an action to a Society4 contract", async () => {
    const { chain, calls } = stubChain();
    const res = await buildApi({ chain, allowedTargets: [IDENTITY] }).inject({
      method: "POST",
      url: "/actions",
      payload: { ...action(IDENTITY), auth },
    });
    expect(res.statusCode).toBe(200);
    expect(calls).toEqual(["relay"]);
  });

  it("lets a wallet call itself, to move to a new passkey", async () => {
    const { chain } = stubChain();
    const res = await buildApi({ chain, allowedTargets: [IDENTITY] }).inject({
      method: "POST",
      url: "/actions",
      payload: { ...action(WALLET), auth },
    });
    expect(res.statusCode).toBe(200);
  });

  it("won't pay for calls to other contracts", async () => {
    const { chain, calls } = stubChain();
    const res = await buildApi({ chain, allowedTargets: [IDENTITY] }).inject({
      method: "POST",
      url: "/actions",
      payload: { ...action(OTHER), auth },
    });
    expect(res.statusCode).toBe(400);
    expect(calls).toEqual([]);
  });

  it("rejects malformed requests", async () => {
    const { chain } = stubChain();
    const api = buildApi({ chain, allowedTargets: [IDENTITY] });
    expect((await api.inject({ method: "POST", url: "/wallets", payload: { qx: "0x12" } })).statusCode).toBe(400);
    expect(
      (await api.inject({ method: "POST", url: "/actions", payload: { ...action(IDENTITY), auth: { r: "x" } } }))
        .statusCode,
    ).toBe(400);
  });

  it("works without a chain, but says so", async () => {
    const api = buildApi({ allowedTargets: [] });
    expect((await api.inject({ method: "GET", url: "/health" })).json()).toEqual({ ok: true });
    expect((await api.inject({ method: "POST", url: "/wallets", payload: {} })).statusCode).toBe(503);
  });
});

describe("paying fees needs a login, within limits", () => {
  const verify = async (t: string) => (t.endsWith("-token") ? t.slice(0, -6) : Promise.reject(new Error("bad token")));
  const build = (perPersonPerHour = 2, perDay = 100) => {
    const { chain, calls } = stubChain();
    const api = buildApi({ chain, allowedTargets: [IDENTITY], chainLimits: { verify, perPersonPerHour, perDay } });
    const post = (url: string, payload: object, who?: string) =>
      api.inject({ method: "POST", url, payload, headers: who ? { authorization: `Bearer ${who}-token` } : {} });
    return { post, calls };
  };

  it("refuses anyone without a Society4 login", async () => {
    const { post, calls } = build();
    expect((await post("/wallets", { qx: h32, qy: h32 })).statusCode).toBe(401);
    expect((await post("/actions", { ...action(IDENTITY), auth })).statusCode).toBe(401);
    expect(calls).toEqual([]);
  });

  it("limits each person per hour, and the server per day", async () => {
    const { post } = build(2, 3);
    expect((await post("/wallets", { qx: h32, qy: h32 }, "ann")).statusCode).toBe(200);
    expect((await post("/actions", { ...action(IDENTITY), auth }, "ann")).statusCode).toBe(200);
    expect((await post("/actions", { ...action(IDENTITY), auth }, "ann")).statusCode).toBe(429);
    expect((await post("/actions/challenge", action(IDENTITY), "ann")).statusCode).toBe(200); // free
    expect((await post("/actions", { ...action(IDENTITY), auth }, "bert")).statusCode).toBe(200);
    expect((await post("/actions", { ...action(IDENTITY), auth }, "cas")).statusCode).toBe(429); // daily limit
    // Cancelling still works when the limits are used up.
    const cancel = { ...action(IDENTITY), data: toFunctionSelector("function cancelRecovery()"), auth };
    expect((await post("/actions", cancel, "ann")).statusCode).toBe(200);
    expect((await post("/actions", cancel, "cas")).statusCode).toBe(200);
  });
});
