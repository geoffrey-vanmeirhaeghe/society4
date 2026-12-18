// SPDX-License-Identifier: EUPL-1.2
// What apps send to the backbone (phase 1, #72): circle updates and contribution objects.
//
// The backbone only checks that a message makes sense, never whether help really happened
// (apps decide that themselves, #68):
//   - the circle was made by this app,
//   - every person it names logged in to this app (shown once with a login token made for the app),
//   - in a contribution, everyone who asked or helped is a member or guest of the circle,
//   - the split gives every helper a share, and the shares add up to the whole.
// Everything is written on-chain in the next batch (batches.ts).
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Db } from "./db.js";

/** A split is given in parts of 10,000, as in the log contract. */
export const WHOLE = 10_000;
/** Keeps one circle update small enough for a batch. Not a rule about circles. */
export const MAX_PEOPLE_PER_CIRCLE = 500;

export class Refused extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

// ------------------------------------------------------------------------------------- app keys

const hash = (v: string) => createHash("sha256").update(v).digest("hex");

/** An app key looks like `s4app_<app id>_<secret>`. Only its hash is stored. */
export function newAppKey(appId: string): string {
  return `s4app_${appId}_${randomBytes(32).toString("base64url")}`;
}

/** Returns the app id for a key, or undefined. Paused apps are found too; the caller decides. */
export async function appForKey(db: Db, key: string | undefined): Promise<{ id: string; paused: boolean; loginClient: string } | undefined> {
  const m = /^s4app_(\d+)_[\w-]{43}$/.exec(key ?? "");
  if (!m) return undefined;
  const { rows } = await db.query<{ id: string; key_hash: string; paused: boolean; login_client: string }>(
    "SELECT id::text, key_hash, paused, login_client FROM apps WHERE id = $1",
    [m[1]],
  );
  const row = rows[0];
  if (!row) return undefined;
  const a = Buffer.from(row.key_hash, "hex");
  const b = Buffer.from(hash(key!), "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return undefined;
  return { id: row.id, paused: row.paused, loginClient: row.login_client };
}

// --------------------------------------------------------------------------------- registration

export interface NewApp {
  name: string;
  team: string;
  codeUrl: string;
  loginClient: string;
}

const text = (v: unknown, max: number): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= max;

export function parseNewApp(body: unknown): NewApp {
  const b = (body ?? {}) as Record<string, unknown>;
  if (!text(b.name, 100)) throw new Refused("name is needed (up to 100 characters)");
  if (!text(b.team, 200)) throw new Refused("team is needed (up to 200 characters)");
  if (!text(b.codeUrl, 300) || !/^https:\/\/\S+$/.test(b.codeUrl)) throw new Refused("codeUrl must be an https link to the code");
  if (!text(b.loginClient, 100) || !/^[a-z0-9][a-z0-9-]*$/.test(b.loginClient)) {
    throw new Refused("loginClient must be the client id your users log in with (lowercase letters, digits and dashes)");
  }
  return { name: b.name.trim(), team: b.team.trim(), codeUrl: b.codeUrl, loginClient: b.loginClient };
}

/** Open registration (#69): no approval. Every app shows up on the admin page for review. */
export async function registerApp(db: Db, app: NewApp): Promise<{ id: string; key: string }> {
  return db.transaction(async (tx) => {
    const taken = await tx.query("SELECT 1 FROM apps WHERE login_client = $1", [app.loginClient]);
    if (taken.rows.length) throw new Refused("an app with that login client is already registered", 409);
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO apps (name, team, code_url, login_client, key_hash) VALUES ($1, $2, $3, $4, '') RETURNING id::text`,
      [app.name, app.team, app.codeUrl, app.loginClient],
    );
    const id = rows[0].id;
    const key = newAppKey(id);
    await tx.query("UPDATE apps SET key_hash = $2 WHERE id = $1", [id, hash(key)]);
    return { id, key };
  });
}

/** A new key for an app; the old one stops working at once (admin only). */
export async function replaceAppKey(db: Db, appId: string): Promise<string | undefined> {
  const key = newAppKey(appId);
  const { rows } = await db.query("UPDATE apps SET key_hash = $2 WHERE id = $1 RETURNING id", [appId, hash(key)]);
  return rows.length ? key : undefined;
}

// --------------------------------------------------------------------------------------- people

/** The person's Society4 number, made the first time the backbone hears of them. */
export async function numberOf(db: Db, loginId: string): Promise<string> {
  const known = await db.query<{ number: string }>("SELECT number::text FROM people WHERE login_id = $1", [loginId]);
  if (known.rows[0]) return known.rows[0].number;
  await db.query("INSERT INTO people (login_id) VALUES ($1) ON CONFLICT DO NOTHING", [loginId]);
  const { rows } = await db.query<{ number: string }>("SELECT number::text FROM people WHERE login_id = $1", [loginId]);
  return rows[0].number;
}

/** Records that this person logged in to this app, so the app may name them. */
export async function linkPerson(db: Db, appId: string, loginId: string): Promise<string> {
  const number = await numberOf(db, loginId);
  await db.query("INSERT INTO app_people (app_id, number) VALUES ($1, $2) ON CONFLICT DO NOTHING", [appId, number]);
  return number;
}

const numberList = (v: unknown, what: string, { empty }: { empty: boolean }): string[] => {
  if (!Array.isArray(v) || (!empty && v.length === 0)) throw new Refused(`${what} must be a list of Society4 numbers${empty ? "" : " (at least one)"}`);
  const out = v.map((n) => {
    const s = typeof n === "number" ? String(n) : n;
    if (typeof s !== "string" || !/^[1-9]\d{0,18}$/.test(s)) throw new Refused(`${what}: ${JSON.stringify(n)} is not a Society4 number`);
    return s;
  });
  if (new Set(out).size !== out.length) throw new Refused(`${what} names someone twice`);
  return out;
};

async function checkKnown(db: Db, appId: string, numbers: string[]) {
  if (!numbers.length) return;
  const { rows } = await db.query<{ number: string }>(
    "SELECT number::text FROM app_people WHERE app_id = $1 AND number = ANY($2::bigint[])",
    [appId, numbers],
  );
  const known = new Set(rows.map((r) => r.number));
  const unknown = numbers.filter((n) => !known.has(n));
  if (unknown.length) throw new Refused(`these people never logged in to this app: ${unknown.join(", ")}`, 403);
}

// -------------------------------------------------------------------------------------- circles

const fingerprint = (v: unknown, what: string): string => {
  if (typeof v !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(v)) throw new Refused(`${what} must be a 32-byte hex fingerprint`);
  return v.toLowerCase();
};

export interface CircleState {
  agreement: string;
  members: string[];
  guests: string[];
}

export function parseCircle(body: unknown): CircleState {
  const b = (body ?? {}) as Record<string, unknown>;
  const agreement = fingerprint(b.agreement, "agreement");
  const members = numberList(b.members, "members", { empty: true });
  const guests = numberList(b.guests ?? [], "guests", { empty: true });
  if (members.some((m) => guests.includes(m))) throw new Refused("someone can't be a member and a guest at once");
  if (members.length + guests.length > MAX_PEOPLE_PER_CIRCLE) throw new Refused(`a circle update can name up to ${MAX_PEOPLE_PER_CIRCLE} people`);
  return { agreement, members, guests };
}

/** Creates a circle (circle = null) or replaces its member list, guests and agreement. */
export async function saveCircle(db: Db, appId: string, circle: string | null, state: CircleState): Promise<string> {
  await checkKnown(db, appId, [...state.members, ...state.guests]);
  return db.transaction(async (tx) => {
    let id = circle;
    const values = [state.agreement, JSON.stringify(state.members), JSON.stringify(state.guests)];
    if (id === null) {
      const { rows } = await tx.query<{ id: string }>(
        "INSERT INTO circles (app_id, agreement, members, guests) VALUES ($1, $2, $3, $4) RETURNING id::text",
        [appId, ...values],
      );
      id = rows[0].id;
    } else {
      const { rows } = await tx.query(
        "UPDATE circles SET agreement = $3, members = $4, guests = $5, updated_at = now() WHERE id = $1 AND app_id = $2 RETURNING id",
        [id, appId, ...values],
      );
      if (!rows.length) throw new Refused("this app has no circle with that number", 404);
    }
    await tx.query(
      "INSERT INTO circle_updates (circle_id, app_id, agreement, members, guests) VALUES ($1, $2, $3, $4, $5)",
      [id, appId, ...values],
    );
    return id;
  });
}

// -------------------------------------------------------------------------------- contributions

export interface ContributionObject {
  circle: string;
  at: Date;
  ref: string;
  requestors: string[];
  contributors: string[];
  split: number[];
}

const ZERO = `0x${"0".repeat(64)}`;

export function parseContribution(body: unknown, now = new Date()): ContributionObject {
  const b = (body ?? {}) as Record<string, unknown>;
  const circle = typeof b.circle === "number" ? String(b.circle) : b.circle;
  if (typeof circle !== "string" || !/^[1-9]\d{0,18}$/.test(circle)) throw new Refused("circle must be a circle number");
  const at = typeof b.at === "string" ? new Date(b.at) : undefined;
  if (!at || isNaN(at.getTime()) || at.getTime() > now.getTime() + 60_000) throw new Refused("at must be the time the help happened (not in the future)");
  const ref = b.ref === undefined ? ZERO : fingerprint(b.ref, "ref");
  const requestors = numberList(b.requestors, "requestors", { empty: false });
  const contributors = numberList(b.contributors, "contributors", { empty: false });
  const split = b.split ?? (contributors.length === 1 ? [WHOLE] : undefined);
  if (!Array.isArray(split) || split.length !== contributors.length || !split.every((s) => Number.isInteger(s) && s >= 0 && s <= WHOLE)) {
    throw new Refused(`split must give each contributor a share in parts of ${WHOLE}`);
  }
  if (split.reduce((a, s) => a + s, 0) !== WHOLE) throw new Refused(`the shares in split must add up to ${WHOLE}`);
  return { circle, at, ref, requestors, contributors, split };
}

/** Stores a contribution object. Returns the receipt the app keeps. */
export async function addContribution(db: Db, appId: string, c: ContributionObject) {
  const { rows } = await db.query<{ members: string[]; guests: string[] }>(
    "SELECT members, guests FROM circles WHERE id = $1 AND app_id = $2",
    [c.circle, appId],
  );
  if (!rows.length) throw new Refused("this app has no circle with that number", 404);
  const inCircle = new Set([...rows[0].members, ...rows[0].guests]);
  const outside = [...c.requestors, ...c.contributors].filter((n) => !inCircle.has(n));
  if (outside.length) throw new Refused(`not in this circle: ${[...new Set(outside)].join(", ")}`);
  const { rows: added } = await db.query<{ id: string; created_at: Date }>(
    `INSERT INTO contributions (circle_id, app_id, at, ref, requestors, contributors, split)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id::text, created_at`,
    [c.circle, appId, c.at, c.ref, JSON.stringify(c.requestors), JSON.stringify(c.contributors), JSON.stringify(c.split)],
  );
  return { id: added[0].id, receivedAt: new Date(added[0].created_at).toISOString() };
}

/** Where a contribution is on-chain: waiting for the next batch, or in batch n with its transaction. */
export async function contributionStatus(db: Db, appId: string, id: string) {
  const { rows } = await db.query<{ batch_id: number | null; tx_hash: string | null }>(
    `SELECT c.batch_id, b.tx_hash FROM contributions c LEFT JOIN batches b ON b.id = c.batch_id
     WHERE c.id = $1 AND c.app_id = $2`,
    [id, appId],
  );
  if (!rows.length) return undefined;
  const r = rows[0];
  return { batch: r.batch_id, tx: r.tx_hash, onChain: !!r.tx_hash };
}
