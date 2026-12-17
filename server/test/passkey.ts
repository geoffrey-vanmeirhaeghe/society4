// A software stand-in for a phone's passkey, for tests: signs WebAuthn assertions with P-256.
import { createHash, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import type { Hex } from "viem";
import type { WebAuthnAuth } from "../src/chain.js";

const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const hex = (b: Buffer): Hex => `0x${b.toString("hex")}`;
const sha256 = (b: Buffer) => createHash("sha256").update(b).digest();

export class TestPasskey {
  private readonly privateKey: KeyObject;
  readonly qx: Hex;
  readonly qy: Hex;

  constructor() {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    this.privateKey = privateKey;
    const jwk = publicKey.export({ format: "jwk" });
    this.qx = hex(Buffer.from(jwk.x!, "base64url"));
    this.qy = hex(Buffer.from(jwk.y!, "base64url"));
  }

  /** What a browser's navigator.credentials.get() returns, as an app sends it to the server (base64url, DER signature). */
  assert(challenge: Hex, credentialId: string, origin = "https://app.society4.example", rpId = new URL(origin).hostname) {
    const clientDataJSON = JSON.stringify({ type: "webauthn.get", challenge: Buffer.from(challenge.slice(2), "hex").toString("base64url"), origin });
    const authenticatorData = Buffer.concat([sha256(Buffer.from(rpId)), Buffer.from([0x05]), Buffer.alloc(4)]);
    const signature = sign("sha256", Buffer.concat([authenticatorData, sha256(Buffer.from(clientDataJSON))]), this.privateKey);
    return {
      credentialId,
      authenticatorData: authenticatorData.toString("base64url"),
      clientDataJSON: Buffer.from(clientDataJSON).toString("base64url"),
      signature: signature.toString("base64url"),
    };
  }

  /** What a browser's navigator.credentials.get() returns, reshaped for the contract. */
  signChallenge(challenge: Hex): WebAuthnAuth {
    const challengeB64 = Buffer.from(challenge.slice(2), "hex").toString("base64url");
    const clientDataJSON = `{"type":"webauthn.get","challenge":"${challengeB64}","origin":"https://app.society4.example"}`;
    // rpIdHash, flags (user present + user verified), signature counter
    const authenticatorData = Buffer.concat([sha256(Buffer.from("app.society4.example")), Buffer.from([0x05]), Buffer.alloc(4)]);
    const signed = Buffer.concat([authenticatorData, sha256(Buffer.from(clientDataJSON))]);
    const sig = sign("sha256", signed, { key: this.privateKey, dsaEncoding: "ieee-p1363" });
    let s = BigInt(hex(sig.subarray(32)));
    if (s > N / 2n) s = N - s;
    return {
      r: hex(sig.subarray(0, 32)),
      s: `0x${s.toString(16).padStart(64, "0")}`,
      challengeIndex: 23n,
      typeIndex: 1n,
      authenticatorData: hex(authenticatorData),
      clientDataJSON,
    };
  }
}
