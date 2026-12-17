// SPDX-License-Identifier: EUPL-1.2
// Checking a passkey signature (a WebAuthn assertion) on the server, against the public key the
// login told us about. Used when a helper says "I did it": their phone signs exactly that statement.
import { createHash, createPublicKey, timingSafeEqual, verify } from "node:crypto";

/** What navigator.credentials.get() returns, with the binary parts in base64url. */
export interface Assertion {
  credentialId: string;
  authenticatorData: string;
  clientDataJSON: string;
  /** DER-encoded ECDSA signature, as browsers return it. */
  signature: string;
}

export interface PasskeyPublicKey {
  qx: string; // 0x-hex, 32 bytes
  qy: string;
}

export interface Expected {
  /** The challenge bytes the server handed out. */
  challenge: Buffer;
  /** Web origins allowed to ask for the signature, e.g. https://daycare.society4.be */
  origins: string[];
  /**
   * The passkeys' "relying party": the domain they belong to. The Society4 login makes passkeys for the
   * shared parent domain (e.g. society4.be), so every app on a subdomain can use them. Defaults to the origin's host.
   */
  rpId?: string;
}

const sha256 = (b: Buffer) => createHash("sha256").update(b).digest();
const b64 = (s: string) => Buffer.from(s, "base64url");
const hexBytes = (h: string) => Buffer.from(h.replace(/^0x/, ""), "hex");

/** True when the assertion is a fresh, user-present signature over `expected.challenge` by this passkey. */
export function verifyAssertion(a: Assertion, key: PasskeyPublicKey, expected: Expected): boolean {
  try {
    const clientDataRaw = b64(a.clientDataJSON);
    const clientData = JSON.parse(clientDataRaw.toString("utf8")) as { type?: string; challenge?: string; origin?: string };
    if (clientData.type !== "webauthn.get") return false;
    const challenge = b64(clientData.challenge ?? "");
    if (challenge.length !== expected.challenge.length || !timingSafeEqual(challenge, expected.challenge)) return false;
    if (!clientData.origin || !expected.origins.includes(clientData.origin)) return false;

    const authData = b64(a.authenticatorData);
    if (authData.length < 37) return false;
    // The passkey must belong to Society4: rpIdHash is sha256 of the domain the passkeys were made for.
    const rpId = expected.rpId ?? new URL(clientData.origin).hostname;
    if (!authData.subarray(0, 32).equals(sha256(Buffer.from(rpId)))) return false;
    if ((authData[32] & 0x01) === 0) return false; // user present

    const publicKey = createPublicKey({
      key: { kty: "EC", crv: "P-256", x: hexBytes(key.qx).toString("base64url"), y: hexBytes(key.qy).toString("base64url") },
      format: "jwk",
    });
    return verify("sha256", Buffer.concat([authData, sha256(clientDataRaw)]), publicKey, b64(a.signature));
  } catch {
    return false;
  }
}
