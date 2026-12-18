import { exportJWK, generateKeyPair, SignJWT, createLocalJWKSet } from "jose";
import { describe, expect, it } from "vitest";
import { clientTokenVerifier, personVerifier } from "../src/people-api.js";

const ISSUER = "https://login.society4.example/realms/society4";

describe("login tokens", () => {
  it("only accepts tokens made for an approved app", async () => {
    const { privateKey, publicKey } = await generateKeyPair("ES256");
    const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), alg: "ES256", kid: "k" }] });
    const token = (aud: string) =>
      new SignJWT({}).setProtectedHeader({ alg: "ES256", kid: "k" }).setIssuer(ISSUER).setSubject("ann").setAudience(aud).setExpirationTime("5m").sign(privateKey);

    const verify = personVerifier(ISSUER, keys, ["daycare"]);
    expect(await verify(await token("daycare"))).toBe("ann");
    await expect(verify(await token("rogue-app"))).rejects.toThrow();
    await expect(personVerifier(ISSUER, keys)(await token("daycare"))).rejects.toThrow(); // none approved
  });
});

describe("login tokens an app shows to name a person", () => {
  it("only counts for the app the token was made for", async () => {
    const { privateKey, publicKey } = await generateKeyPair("ES256");
    const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), alg: "ES256", kid: "k" }] });
    const base = () => new SignJWT({}).setProtectedHeader({ alg: "ES256", kid: "k" }).setIssuer(ISSUER).setSubject("ann").setExpirationTime("5m");
    const verify = clientTokenVerifier(ISSUER, keys);
    expect(await verify(await base().setAudience("daycare").sign(privateKey), "daycare")).toBe("ann"); // ID token
    const access = new SignJWT({ azp: "daycare" }).setProtectedHeader({ alg: "ES256", kid: "k" }).setIssuer(ISSUER).setSubject("ann");
    expect(await verify(await access.setAudience("account").setExpirationTime("5m").sign(privateKey), "daycare")).toBe("ann"); // access token
    await expect(verify(await base().setAudience("food").sign(privateKey), "daycare")).rejects.toThrow();
    await expect(verify(await base().setAudience("daycare").setIssuer("https://evil.example").sign(privateKey), "daycare")).rejects.toThrow();
  });
});
