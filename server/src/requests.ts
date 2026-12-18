// SPDX-License-Identifier: EUPL-1.2
// The shared request service. Every contribution starts from a request:
//   - one person asks (one helper, or several helpers for a bigger job), or
//   - several people ask together (one helper helps them all), or
//   - a rotation the circle agreed on asks on their behalf (daycare: each week someone else hosts).
// Help can only be logged against a request, by a helper who took it, signed with their own passkey.
// Every person who asked hears about it, and silence counts as yes after 7 days (on-chain).
import { randomBytes } from "node:crypto";
import { encodeAbiParameters, keccak256, toHex, type Hex } from "viem";
import { decrypt, encrypt } from "./crypto.js";
import type { Db } from "./db.js";
import { addEntry } from "./entries.js";
import { notify } from "./notifications.js";
import { verifyAssertion, type Assertion } from "./webauthn.js";

/** Who is who: login people to on-chain people, and who is in a circle. Read from the chain in production. */
export interface Directory {
  /** The person's on-chain id, or undefined while they're not a full member (yet). */
  personOf(loginId: string): Promise<bigint | undefined>;
  /** Current members of a circle; loginId is known for people who use the Society4 login. */
  members(circle: bigint): Promise<{ personId: bigint; loginId?: string }[]>;
  /** Whether the person is a guest of the circle right now (a stand-in from outside). */
  isGuest?(circle: bigint, person: bigint): Promise<boolean>;
}

export class RequestError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409,
    message: string,
  ) {
    super(message);
  }
}

export const MAX_HELPERS = 50; // a circle has at most 50 people
export const CHALLENGE_TTL_MS = 10 * 60 * 1000;
export const DEFAULT_HORIZON_DAYS = 7; // rotations create their requests a week ahead
export const MAX_AUTO_HOURS = 7 * 24;

type Details = Record<string, unknown>;
type Sealed = { salt: string; details: Details };

export interface RequestView {
  id: string;
  circle: string;
  state: string;
  details: Details;
  helpersNeeded: number;
  askers: string[];
  helpers: { loginId: string; done: boolean }[];
  rotation: boolean;
  /** When a rotation turn counts by itself (app option), unless someone skips it first. */
  countsAutomaticallyAt: string | null;
  createdAt: string;
}

const seal = (key: Buffer, details: Details) => {
  const salt = randomBytes(16).toString("hex");
  return { enc: encrypt(key, JSON.stringify({ salt, details } satisfies Sealed)), fingerprint: keccak256(toHex(salt + JSON.stringify(details))) };
};
const open = (key: Buffer, enc: string) => (JSON.parse(decrypt(key, enc)) as Sealed).details;

async function me(dir: Directory, loginId: string): Promise<bigint> {
  const person = await dir.personOf(loginId);
  if (person === undefined) throw new RequestError(403, "only Society4 members can ask or help");
  return person;
}

async function inCircle(dir: Directory, circle: bigint, person: bigint) {
  const members = await dir.members(circle);
  if (!members.some((m) => m.personId === person)) throw new RequestError(403, "you're not in this circle");
  return members;
}

/** Members, and guests standing in from outside: they may see requests and help, not ask. */
async function inCircleOrGuest(dir: Directory, circle: bigint, person: bigint) {
  if (await dir.isGuest?.(circle, person)) return;
  await inCircle(dir, circle, person);
}

interface RequestRow {
  id: string;
  circle_id: string;
  fingerprint: Hex;
  details_enc: string;
  helpers_needed: number;
  state: string;
  schedule_id: string | null;
  created_by: string;
  created_at: Date;
  auto_confirm_at: Date | null;
}

async function load(db: Db, id: string, lock = false): Promise<RequestRow> {
  if (!/^\d+$/.test(id)) throw new RequestError(404, "no such request");
  const { rows } = await db.query<RequestRow>(`SELECT * FROM requests WHERE id = $1${lock ? " FOR UPDATE" : ""}`, [id]);
  if (!rows[0]) throw new RequestError(404, "no such request");
  return rows[0];
}

async function people(db: Db, table: "request_askers" | "request_helpers", id: string) {
  const { rows } = await db.query<{ login_id: string; person_id: string; done_at?: Date | null }>(
    `SELECT * FROM ${table} WHERE request_id = $1 ORDER BY created_at, login_id`,
    [id],
  );
  return rows;
}

async function tell(db: Db, loginIds: (string | undefined)[], topic: "request.new" | "request.accepted" | "contribution.confirm", except?: string) {
  for (const id of new Set(loginIds)) if (id && id !== except) await notify(db, id, topic);
}

// ------------------------------------------------------------------ asking

/** Ask your circle for help. You are the first person who asked; others in the circle can join. */
export async function createRequest(
  db: Db,
  key: Buffer,
  dir: Directory,
  loginId: string,
  input: { circle: bigint; details: Details; helpersNeeded?: number },
): Promise<string> {
  const helpersNeeded = input.helpersNeeded ?? 1;
  if (!Number.isInteger(helpersNeeded) || helpersNeeded < 1 || helpersNeeded > MAX_HELPERS) {
    throw new RequestError(400, `helpersNeeded must be 1 to ${MAX_HELPERS}`);
  }
  const person = await me(dir, loginId);
  const members = await inCircle(dir, input.circle, person);
  const { enc, fingerprint } = seal(key, input.details);
  const id = await db.transaction(async (tx) => {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO requests (circle_id, fingerprint, details_enc, helpers_needed, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [input.circle.toString(), fingerprint, enc, helpersNeeded, loginId],
    );
    await tx.query(`INSERT INTO request_askers (request_id, login_id, person_id) VALUES ($1, $2, $3)`, [rows[0].id, loginId, person.toString()]);
    return String(rows[0].id);
  });
  await tell(db, members.map((m) => m.loginId), "request.new", loginId);
  return id;
}

/** "Me too": join someone's request, so one helper helps you both (one-to-many). */
export async function joinRequest(db: Db, dir: Directory, loginId: string, id: string) {
  const person = await me(dir, loginId);
  // Ask the chain before locking anything.
  await inCircle(dir, BigInt((await load(db, id)).circle_id), person);
  await db.transaction(async (tx) => {
    const r = await load(tx, id, true);
    if (r.schedule_id) throw new RequestError(409, "rotations are set by the circle's schedule");
    if (r.state !== "open") throw new RequestError(409, "this request is no longer open");
    if ((await people(tx, "request_helpers", id)).some((h) => h.login_id === loginId)) {
      throw new RequestError(409, "you're helping with this request");
    }
    await tx.query(`INSERT INTO request_askers (request_id, login_id, person_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [
      id,
      loginId,
      person.toString(),
    ]);
  });
}

/** Take a helper's spot (offer and claim). When all spots are taken, the request is full. */
export async function offerHelp(db: Db, dir: Directory, loginId: string, id: string) {
  const person = await me(dir, loginId);
  await inCircleOrGuest(dir, BigInt((await load(db, id)).circle_id), person);
  const askers = await db.transaction(async (tx) => {
    const r = await load(tx, id, true);
    if (r.state !== "open") throw new RequestError(409, "this request is no longer open");
    const askers = await people(tx, "request_askers", id);
    if (askers.some((a) => a.login_id === loginId)) throw new RequestError(409, "you can't help with your own request");
    const helpers = await people(tx, "request_helpers", id);
    if (helpers.some((h) => h.login_id === loginId)) return undefined;
    await tx.query(`INSERT INTO request_helpers (request_id, login_id, person_id) VALUES ($1, $2, $3)`, [id, loginId, person.toString()]);
    if (helpers.length + 1 >= r.helpers_needed) await tx.query(`UPDATE requests SET state = 'full' WHERE id = $1`, [id]);
    return askers;
  });
  if (askers) await tell(db, askers.map((a) => a.login_id), "request.accepted");
}

/** Step back as a helper before the help is done, or (as someone who asked) say "no thanks" to a helper. */
export async function removeHelper(db: Db, loginId: string, id: string, helperLoginId = loginId) {
  await db.transaction(async (tx) => {
    const r = await load(tx, id, true);
    if (helperLoginId !== loginId && !(await people(tx, "request_askers", id)).some((a) => a.login_id === loginId)) {
      throw new RequestError(403, "only the people who asked can choose their helpers");
    }
    const helper = (await people(tx, "request_helpers", id)).find((h) => h.login_id === helperLoginId);
    if (!helper) throw new RequestError(404, "not a helper on this request");
    if (helper.done_at) throw new RequestError(409, "this help is already logged");
    await tx.query(`DELETE FROM request_helpers WHERE request_id = $1 AND login_id = $2`, [id, helperLoginId]);
    if (r.state === "full") await tx.query(`UPDATE requests SET state = 'open' WHERE id = $1`, [id]);
  });
}

/** The person who asked can cancel, as long as no help was logged yet. */
export async function cancelRequest(db: Db, loginId: string, id: string) {
  await db.transaction(async (tx) => {
    const r = await load(tx, id, true);
    if (r.created_by !== loginId) throw new RequestError(403, "only the person who asked can cancel");
    if ((await people(tx, "request_helpers", id)).some((h) => h.done_at)) throw new RequestError(409, "help was already logged");
    await tx.query(`UPDATE requests SET state = 'cancelled' WHERE id = $1`, [id]);
  });
}

/** Requests in a circle, for its members only. Cancelled ones are left out. */
export async function listRequests(db: Db, key: Buffer, dir: Directory, loginId: string, circle: bigint): Promise<RequestView[]> {
  await inCircleOrGuest(dir, circle, await me(dir, loginId));
  const { rows } = await db.query<RequestRow>(
    `SELECT * FROM requests WHERE circle_id = $1 AND state <> 'cancelled' ORDER BY id DESC LIMIT 200`,
    [circle.toString()],
  );
  return Promise.all(rows.map((r) => view(db, key, r)));
}

async function view(db: Db, key: Buffer, r: RequestRow): Promise<RequestView> {
  return {
    id: String(r.id),
    circle: String(r.circle_id),
    state: r.state,
    details: open(key, r.details_enc),
    helpersNeeded: r.helpers_needed,
    askers: (await people(db, "request_askers", String(r.id))).map((a) => a.login_id),
    helpers: (await people(db, "request_helpers", String(r.id))).map((h) => ({ loginId: h.login_id, done: !!h.done_at })),
    rotation: r.schedule_id !== null,
    countsAutomaticallyAt: r.auto_confirm_at ? new Date(r.auto_confirm_at).toISOString() : null,
    createdAt: new Date(r.created_at).toISOString(),
  };
}

// ------------------------------------------------------------------ "I did it"

/** What the helper's passkey must sign to say "I did it" for this request. Valid for 10 minutes, once. */
export async function doneChallenge(db: Db, loginId: string, id: string, now = new Date()): Promise<Hex> {
  const r = await load(db, id);
  const helper = (await people(db, "request_helpers", id)).find((h) => h.login_id === loginId);
  if (!helper) throw new RequestError(403, "only a helper on this request can log it");
  if (helper.done_at) throw new RequestError(409, "you already logged this help");
  if (r.state === "cancelled") throw new RequestError(409, "this request was cancelled");
  const challenge = keccak256(
    encodeAbiParameters(
      [{ type: "string" }, { type: "bytes32" }, { type: "uint256" }, { type: "bytes32" }],
      ["society4.request.done", r.fingerprint, BigInt(helper.person_id), toHex(randomBytes(32))],
    ),
  );
  await db.query(`DELETE FROM done_challenges WHERE expires_at < $1`, [now]);
  await db.query(`INSERT INTO done_challenges (challenge, request_id, login_id, expires_at) VALUES ($1, $2, $3, $4)`, [
    challenge,
    id,
    loginId,
    new Date(now.getTime() + CHALLENGE_TTL_MS),
  ]);
  return challenge;
}

/**
 * The helper says "I did it", signed with one of their own passkeys. One entry is logged for
 * each person who asked, and each of them is told (they have 7 days to object).
 */
export async function markDone(
  db: Db,
  key: Buffer,
  loginId: string,
  id: string,
  input: { challenge: Hex; assertion: Assertion; note?: string },
  origins: string[],
  now = new Date(),
  rpId?: string,
): Promise<number[]> {
  const { entries, askers } = await db.transaction(async (tx) => {
    const { rows: ch } = await tx.query<{ request_id: string; login_id: string; expires_at: Date }>(
      `DELETE FROM done_challenges WHERE challenge = $1 RETURNING request_id, login_id, expires_at`,
      [input.challenge],
    );
    const c = ch[0];
    if (!c || String(c.request_id) !== id || c.login_id !== loginId || new Date(c.expires_at) < now) {
      throw new RequestError(403, "ask for a new challenge and sign it with your passkey");
    }
    const { rows: keys } = await tx.query<{ qx: string; qy: string }>(
      `SELECT qx, qy FROM passkeys WHERE credential_id = $1 AND person_id = $2`,
      [input.assertion?.credentialId ?? "", loginId],
    );
    const challenge = Buffer.from(input.challenge.slice(2), "hex");
    if (!keys[0] || !verifyAssertion(input.assertion, keys[0], { challenge, origins, rpId })) {
      throw new RequestError(403, "that passkey signature is not valid");
    }

    const r = await load(tx, id, true);
    if (r.state === "cancelled") throw new RequestError(409, "this request was cancelled");
    const helper = (await people(tx, "request_helpers", id)).find((h) => h.login_id === loginId);
    if (!helper || helper.done_at) throw new RequestError(409, "you already logged this help");
    const askers = await people(tx, "request_askers", id);
    const details = {
      request: id,
      ...(typeof input.note === "string" ? { note: input.note.slice(0, 500) } : {}),
      signedBy: input.assertion.credentialId,
      signature: input.assertion,
    };
    const entries: number[] = [];
    for (const a of askers) {
      const entry = await addEntry(tx, key, {
        circle: BigInt(r.circle_id),
        helper: BigInt(helper.person_id),
        helped: BigInt(a.person_id),
        request: r.fingerprint,
        details,
      });
      entries.push(entry.id);
    }
    await tx.query(`UPDATE request_helpers SET done_at = $3 WHERE request_id = $1 AND login_id = $2`, [id, loginId, now]);
    const helpers = await people(tx, "request_helpers", id);
    if (helpers.length >= r.helpers_needed && helpers.every((h) => h.done_at)) {
      await tx.query(`UPDATE requests SET state = 'done' WHERE id = $1`, [id]);
    }
    return { entries, askers };
  });
  await tell(db, askers.map((a) => a.login_id), "contribution.confirm");
  return entries;
}

// ------------------------------------------------------------------ rotations

/**
 * Propose a rotation for the circle (daycare: each turn one person hosts everyone else's kids).
 * It starts once every person in it has said yes.
 */
export async function createSchedule(
  db: Db,
  key: Buffer,
  dir: Directory,
  loginId: string,
  input: {
    circle: bigint;
    details: Details;
    members: string[];
    everyDays: number;
    firstAt: Date;
    /** App option: count each turn automatically this many hours after it, unless someone says it didn't happen. */
    autoConfirmAfterHours?: number;
  },
): Promise<string> {
  const person = await me(dir, loginId);
  const circle = await inCircle(dir, input.circle, person);
  const order = input.members;
  if (!Array.isArray(order) || order.length < 2 || new Set(order).size !== order.length) {
    throw new RequestError(400, "a rotation needs at least 2 different people");
  }
  if (!Number.isInteger(input.everyDays) || input.everyDays < 1 || input.everyDays > 365) {
    throw new RequestError(400, "everyDays must be 1 to 365");
  }
  if (Number.isNaN(input.firstAt.getTime())) throw new RequestError(400, "firstAt must be a date");
  const auto = input.autoConfirmAfterHours;
  if (auto !== undefined && (!Number.isInteger(auto) || auto < 1 || auto > MAX_AUTO_HOURS)) {
    throw new RequestError(400, `autoConfirmAfterHours must be 1 to ${MAX_AUTO_HOURS}`);
  }
  const members = order.map((m) => circle.find((c) => c.loginId === m));
  if (members.some((m) => !m)) throw new RequestError(400, "everyone in a rotation must be in the circle");
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO schedules (circle_id, details_enc, members, every_days, next_at, created_by, auto_after_hours)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [
      input.circle.toString(),
      encrypt(key, JSON.stringify(input.details)),
      JSON.stringify(members.map((m) => ({ loginId: m!.loginId, personId: m!.personId.toString() }))),
      input.everyDays,
      input.firstAt,
      loginId,
      auto ?? null,
    ],
  );
  const id = String(rows[0].id);
  if (order.includes(loginId)) await agreeSchedule(db, loginId, id);
  await tell(db, order, "request.new", loginId);
  return id;
}

interface ScheduleRow {
  id: string;
  circle_id: string;
  details_enc: string;
  members: { loginId: string; personId: string }[] | string;
  every_days: number;
  next_at: Date;
  next_turn: number;
  state: string;
  auto_after_hours: number | null;
}
const membersOf = (s: ScheduleRow) => (typeof s.members === "string" ? JSON.parse(s.members) : s.members) as { loginId: string; personId: string }[];

async function loadSchedule(db: Db, id: string, loginId: string) {
  if (!/^\d+$/.test(id)) throw new RequestError(404, "no such rotation");
  const { rows } = await db.query<ScheduleRow>(`SELECT * FROM schedules WHERE id = $1 FOR UPDATE`, [id]);
  if (!rows[0]) throw new RequestError(404, "no such rotation");
  if (!membersOf(rows[0]).some((m) => m.loginId === loginId)) throw new RequestError(403, "you're not in this rotation");
  return rows[0];
}

/** Say yes to a rotation you're in. When everyone said yes, it starts. */
export async function agreeSchedule(db: Db, loginId: string, id: string) {
  await db.transaction(async (tx) => {
    const s = await loadSchedule(tx, id, loginId);
    if (s.state === "stopped") throw new RequestError(409, "this rotation was stopped");
    await tx.query(`INSERT INTO schedule_agreements (schedule_id, login_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [id, loginId]);
    const { rows } = await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM schedule_agreements WHERE schedule_id = $1`, [id]);
    if (rows[0].n >= membersOf(s).length) await tx.query(`UPDATE schedules SET state = 'active' WHERE id = $1`, [id]);
  });
}

/** Anyone in a rotation can stop it. Turns already created stay; no new ones are made. */
export async function stopSchedule(db: Db, loginId: string, id: string) {
  await db.transaction(async (tx) => {
    await loadSchedule(tx, id, loginId);
    await tx.query(`UPDATE schedules SET state = 'stopped' WHERE id = $1`, [id]);
  });
}

/**
 * Creates the requests of active rotations up to `horizonDays` ahead. Each turn is one request:
 * the person whose turn it is helps, everyone else in the rotation is someone who asked.
 */
export async function generateRotations(db: Db, key: Buffer, now = new Date(), horizonDays = DEFAULT_HORIZON_DAYS): Promise<number> {
  const until = new Date(now.getTime() + horizonDays * 86_400_000);
  let made = 0;
  const notices: { askers: string[]; helper: string }[] = [];
  await db.transaction(async (tx) => {
    const { rows } = await tx.query<ScheduleRow>(`SELECT * FROM schedules WHERE state = 'active' AND next_at <= $1 FOR UPDATE`, [until]);
    for (const s of rows) {
      const members = membersOf(s);
      const details = JSON.parse(decrypt(key, s.details_enc)) as Details;
      let at = new Date(s.next_at);
      let turn = s.next_turn;
      while (at <= until) {
        const helper = members[turn % members.length];
        const askers = members.filter((m) => m.loginId !== helper.loginId);
        const { enc, fingerprint } = seal(key, { ...details, at: at.toISOString(), turn });
        const { rows: r } = await tx.query<{ id: string }>(
          `INSERT INTO requests (circle_id, fingerprint, details_enc, helpers_needed, state, schedule_id, created_by, auto_confirm_at)
           VALUES ($1, $2, $3, 1, 'full', $4, $5, $6) RETURNING id`,
          [s.circle_id, fingerprint, enc, s.id, `rotation:${s.id}`, s.auto_after_hours ? new Date(at.getTime() + s.auto_after_hours * 3600_000) : null],
        );
        for (const a of askers) {
          await tx.query(`INSERT INTO request_askers (request_id, login_id, person_id) VALUES ($1, $2, $3)`, [r[0].id, a.loginId, a.personId]);
        }
        await tx.query(`INSERT INTO request_helpers (request_id, login_id, person_id) VALUES ($1, $2, $3)`, [r[0].id, helper.loginId, helper.personId]);
        notices.push({ askers: askers.map((a) => a.loginId), helper: helper.loginId });
        made++;
        turn++;
        at = new Date(at.getTime() + s.every_days * 86_400_000);
      }
      await tx.query(`UPDATE schedules SET next_at = $2, next_turn = $3 WHERE id = $1`, [s.id, at, turn]);
    }
  });
  for (const n of notices) await tell(db, [n.helper], "request.new");
  return made;
}

/**
 * A rotation turn didn't happen (or someone else stood in outside the app): the host, or anyone it was
 * for, says so before it's logged. Nothing is logged for it.
 */
export async function skipTurn(db: Db, loginId: string, id: string) {
  await db.transaction(async (tx) => {
    const r = await load(tx, id, true);
    if (!r.schedule_id) throw new RequestError(409, "only rotation turns can be skipped; cancel the request instead");
    const inIt = [...(await people(tx, "request_askers", id)), ...(await people(tx, "request_helpers", id))].some((p) => p.login_id === loginId);
    if (!inIt) throw new RequestError(403, "you're not in this turn");
    if (r.state !== "full") throw new RequestError(409, "this turn is already logged or skipped");
    await tx.query(`UPDATE requests SET state = 'cancelled' WHERE id = $1`, [id]);
  });
}

/**
 * Logs rotation turns whose app counts them automatically and whose time has come. Same entries as a
 * helper's "I did it", marked as automatic; everyone it was for is told and can still object for 7 days.
 */
export async function autoConfirmDue(db: Db, key: Buffer, now = new Date()): Promise<number> {
  const told: string[] = [];
  let logged = 0;
  await db.transaction(async (tx) => {
    const { rows } = await tx.query<RequestRow>(
      `SELECT * FROM requests WHERE state = 'full' AND auto_confirm_at IS NOT NULL AND auto_confirm_at <= $1 ORDER BY id LIMIT 500 FOR UPDATE`,
      [now],
    );
    for (const r of rows) {
      const id = String(r.id);
      const helpers = (await people(tx, "request_helpers", id)).filter((h) => !h.done_at);
      const askers = await people(tx, "request_askers", id);
      for (const h of helpers) {
        for (const a of askers) {
          await addEntry(tx, key, {
            circle: BigInt(r.circle_id),
            helper: BigInt(h.person_id),
            helped: BigInt(a.person_id),
            request: r.fingerprint,
            details: { request: id, auto: true },
          });
          logged++;
        }
        await tx.query(`UPDATE request_helpers SET done_at = $3 WHERE request_id = $1 AND login_id = $2`, [id, h.login_id, now]);
      }
      await tx.query(`UPDATE requests SET state = 'done' WHERE id = $1`, [id]);
      told.push(...askers.map((a) => a.login_id));
    }
  });
  await tell(db, told, "contribution.confirm");
  return logged;
}

// ------------------------------------------------------------------ forgetting

/** A person deleted their account: drop them from requests that are still open, and blank their login id elsewhere. */
export async function forgetRequests(db: Db, loginId: string) {
  const { rows: left } = await db.query<{ request_id: string }>(
    `DELETE FROM request_helpers h USING requests r
      WHERE h.request_id = r.id AND h.login_id = $1 AND h.done_at IS NULL AND r.state IN ('open', 'full')
      RETURNING h.request_id`,
    [loginId],
  );
  for (const { request_id } of left) {
    // Their spot opens again. A rotation turn they were hosting has no host any more.
    await db.query(`UPDATE requests SET state = CASE WHEN schedule_id IS NULL THEN 'open' ELSE 'cancelled' END WHERE id = $1`, [request_id]);
  }
  await db.query(`UPDATE requests SET state = 'cancelled' WHERE created_by = $1 AND state = 'open'`, [loginId]);
  for (const table of ["request_askers", "request_helpers"]) {
    await db.query(`UPDATE ${table} SET login_id = 'forgotten:' || person_id::text WHERE login_id = $1`, [loginId]);
  }
  await db.query(`UPDATE requests SET created_by = 'forgotten' WHERE created_by = $1`, [loginId]);
  const { rows } = await db.query<ScheduleRow>(`SELECT * FROM schedules WHERE members @> $1::jsonb`, [JSON.stringify([{ loginId }])]);
  for (const s of rows) {
    const members = membersOf(s).map((m) => (m.loginId === loginId ? { ...m, loginId: `forgotten:${m.personId}` } : m));
    await db.query(`UPDATE schedules SET state = 'stopped', members = $2 WHERE id = $1`, [s.id, JSON.stringify(members)]);
  }
  await db.query(`UPDATE schedules SET created_by = 'forgotten' WHERE created_by = $1`, [loginId]);
  await db.query(`DELETE FROM schedule_agreements WHERE login_id = $1`, [loginId]);
  await db.query(`DELETE FROM done_challenges WHERE login_id = $1`, [loginId]);
}
