import { describe, expect, it } from "vitest";
import { addEntry, getEntry } from "../src/entries.js";
import { testDb, testKey } from "./helpers.js";

const REQ = `0x${"aa".repeat(32)}` as const;
const monday = { circle: 1n, helper: 2n, helped: 3n, request: REQ, details: { what: "daycare", day: "2026-12-14", hours: 4 } };

describe("entries", () => {
  it("stores details encrypted and reads them back", async () => {
    const db = await testDb();
    const key = testKey();
    const stored = await addEntry(db, key, monday);

    const { rows } = await db.query<{ details_enc: string }>(`SELECT details_enc FROM entries`);
    expect(rows[0].details_enc).not.toContain("daycare");

    const read = await getEntry(db, key, stored.id);
    expect(read?.details).toEqual(monday.details);
    expect(read?.helper).toBe(2n);
  });

  it("gives the same details a different fingerprint each time, so they can't be guessed", async () => {
    const db = await testDb();
    const key = testKey();
    const a = await addEntry(db, key, monday);
    const b = await addEntry(db, key, monday);
    expect(a.detailsHash).not.toBe(b.detailsHash);
  });

  it("refuses helping yourself", async () => {
    const db = await testDb();
    await expect(addEntry(db, testKey(), { ...monday, helped: 2n })).rejects.toThrow();
  });
});
