import { describe, expect, it } from "vitest";
import { decrypt, encrypt, loadKey } from "../src/crypto.js";
import { testKey } from "./helpers.js";

describe("encryption", () => {
  it("decrypts what it encrypted", () => {
    const key = testKey();
    expect(decrypt(key, encrypt(key, "Bob, Monday 14-18"))).toBe("Bob, Monday 14-18");
  });

  it("stores nothing readable", () => {
    const sealed = encrypt(testKey(), "Bob, Monday 14-18");
    expect(Buffer.from(sealed, "base64").toString("utf8")).not.toContain("Bob");
  });

  it("refuses the wrong key", () => {
    const sealed = encrypt(testKey(), "secret");
    expect(() => decrypt(testKey(), sealed)).toThrow();
  });

  it("refuses tampered data", () => {
    const key = testKey();
    const raw = Buffer.from(encrypt(key, "secret"), "base64");
    raw[raw.length - 1] ^= 1;
    expect(() => decrypt(key, raw.toString("base64"))).toThrow();
  });

  it("needs a 32-byte key", () => {
    expect(() => loadKey(undefined)).toThrow();
    expect(() => loadKey(Buffer.alloc(16).toString("base64"))).toThrow();
  });
});
