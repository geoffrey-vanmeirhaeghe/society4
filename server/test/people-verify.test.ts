import { exportJWK, generateKeyPair, SignJWT, createLocalJWKSet } from "jose";
import { describe, expect, it } from "vitest";
import { personVerifier } from "../src/people-api.js";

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
