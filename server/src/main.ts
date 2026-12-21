// Entry point: connects to PostgreSQL, sets up the tables, serves the API, and every hour
// closes a batch of contribution entries and puts its fingerprint on-chain.
import pg from "pg";
import type { Address, Hex } from "viem";
import { buildApi } from "./api.js";
import { buildBatch } from "./batches.js";
import { checkAccounts } from "./account-alerts.js";
import { anchorPending, anchorPendingRequests, anchorRequests, chainDirectory, ChainClient } from "./chain.js";
import { loadKey } from "./crypto.js";
import { buildRequestBatch } from "./request-batches.js";
import { autoConfirmDue, generateRotations } from "./requests.js";
import { fromPool, migrate } from "./db.js";
import { createPendingWallets, keycloakAdmin } from "./login-events.js";
import { chainDoor, openDoorRound } from "./open-door.js";
import { checkSubscribers, deliverDue, signer } from "./events.js";
import { readFileSync } from "node:fs";
import { sendDue } from "./notifications.js";
import { createRemoteJWKSet } from "jose";
import { personVerifier } from "./people-api.js";
import { realSenders } from "./senders.js";

const env = process.env;
const BATCH_EVERY_MS = Number(env.S4_BATCH_EVERY_MS ?? 60 * 60 * 1000);

/** The chain is optional, so a team can try the server before it has contracts or xDAI. */
function chainFromEnv(): ChainClient | undefined {
  if (!env.S4_RPC_URL) return undefined;
  const need = (name: string) => {
    const v = env[name];
    if (!v) throw new Error(`${name} is not set`);
    return v;
  };
  return new ChainClient({
    rpcUrl: env.S4_RPC_URL,
    serverKey: need("S4_SERVER_KEY") as Hex,
    contributionLog: need("S4_CONTRIBUTION_LOG") as Address,
    passkeyFactory: need("S4_PASSKEY_FACTORY") as Address,
    appId: BigInt(need("S4_APP_ID")),
    requestLog: env.S4_REQUEST_LOG as Address | undefined,
    identity: env.S4_IDENTITY as Address | undefined,
    circles: env.S4_CIRCLES as Address | undefined,
  });
}

async function main() {
  const dataKey = loadKey(env.S4_DATA_KEY); // fail fast if the key is missing
  const db = fromPool(new pg.Pool({ connectionString: env.DATABASE_URL }));
  await migrate(db);
  const chain = chainFromEnv();

  const allowedTargets = [env.S4_IDENTITY, env.S4_CIRCLES, env.S4_CONTRIBUTION_LOG].filter(Boolean) as Address[];
  // Only the backbone's own server receives login messages (set S4_LOGIN_EVENTS_SECRET there).
  const loginSecret = env.S4_LOGIN_EVENTS_SECRET;
  if (loginSecret && loginSecret.length < 32) throw new Error("S4_LOGIN_EVENTS_SECRET must be at least 32 characters");
  const loginAdmin = env.S4_LOGIN_URL
    ? keycloakAdmin({
        url: env.S4_LOGIN_URL,
        realm: env.S4_LOGIN_REALM ?? "society4",
        clientId: env.S4_LOGIN_CLIENT_ID ?? "society4-backbone",
        clientSecret: env.S4_LOGIN_CLIENT_SECRET ?? "",
      })
    : undefined;
  const door = chain?.config.identity ? chainDoor(chain) : undefined;
  let walletsRunning = false;
  const makeWallets = async () => {
    if (!chain || walletsRunning) return;
    walletsRunning = true;
    try {
      await createPendingWallets(db, chain, loginAdmin, { warn: (m: string) => app.log.warn(m) } as never);
      // The open door: admit everyone with a wallet, and handle email recoveries (open-door.ts).
      if (door) {
        const r = await openDoorRound(db, door, { warn: (m: string) => app.log.warn(m) });
        if (r.admitted || r.approved || r.completed) app.log.info(r, "open door");
      }
    } catch (err) {
      app.log.error(err, "wallets or the open door failed; will retry");
    } finally {
      walletsRunning = false;
    }
  };

  // The shared event channel (backbone only): S4_EVENT_SUBSCRIBERS points to a JSON list of apps.
  const subscribers = env.S4_EVENT_SUBSCRIBERS
    ? checkSubscribers(JSON.parse(readFileSync(env.S4_EVENT_SUBSCRIBERS, "utf8")), { production: env.NODE_ENV === "production" })
    : [];
  if (subscribers.length && !env.S4_EVENTS_SIGNING_KEY) throw new Error("S4_EVENTS_SIGNING_KEY is needed to send events");
  const eventKey = subscribers.length || loginSecret ? signer(env.S4_EVENTS_SIGNING_KEY) : undefined;
  let delivering = false;
  if (eventKey && subscribers.length) {
    setInterval(async () => {
      if (delivering) return;
      delivering = true;
      try {
        await deliverDue(db, subscribers, eventKey);
      } catch (err) {
        app.log.error(err, "event delivery failed; will retry");
      } finally {
        delivering = false;
      }
    }, 15_000);
  }

  // Notifications (backbone only): needs the login, for people's tokens and their email address.
  // The login may be reached inside the server's own network (S4_LOGIN_URL) while its tokens name its
  // public address as issuer (S4_LOGIN_ISSUER, e.g. https://login.society4.be/realms/society4).
  const loginRealmUrl = env.S4_LOGIN_URL ? `${env.S4_LOGIN_URL.replace(/\/$/, "")}/realms/${env.S4_LOGIN_REALM ?? "society4"}` : undefined;
  const loginIssuer = env.S4_LOGIN_ISSUER || loginRealmUrl;
  const loginKeys = loginRealmUrl ? createRemoteJWKSet(new URL(`${loginRealmUrl}/protocol/openid-connect/certs`)) : undefined;
  // The approved apps (login client ids) whose tokens the backbone accepts. Empty: none.
  const acceptedClients = (env.S4_ACCEPTED_CLIENTS ?? "").split(",").map((c) => c.trim()).filter(Boolean);
  const verifyPerson = loginIssuer ? personVerifier(loginIssuer, loginKeys, acceptedClients) : undefined;
  if (loginIssuer && loginAdmin) {
    const senders = realSenders({
      login: loginAdmin,
      smtpUrl: env.S4_SMTP_URL,
      mailFrom: env.S4_MAIL_FROM,
      vapid: env.S4_VAPID_PUBLIC_KEY
        ? { subject: env.S4_VAPID_SUBJECT ?? "https://society4.be", publicKey: env.S4_VAPID_PUBLIC_KEY, privateKey: env.S4_VAPID_PRIVATE_KEY ?? "" }
        : undefined,
    });
    let sending = false;
    // Alert people when something starts to change who controls their account (they can still cancel).
    if (chain?.config.identity) {
      let watching = false;
      setInterval(async () => {
        if (watching) return;
        watching = true;
        try {
          await checkAccounts(db, chain.public, chain.config.identity!);
        } catch (err) {
          app.log.error(err, "checking account changes failed; will retry");
        } finally {
          watching = false;
        }
      }, 30_000);
    }
    setInterval(async () => {
      if (sending) return;
      sending = true;
      try {
        await sendDue(db, senders);
      } catch (err) {
        app.log.error(err, "sending notifications failed; will retry");
      } finally {
        sending = false;
      }
    }, 10_000);
  }

  // The shared request service (backbone only): needs the login, the chain, and the request log.
  const requestService = !!(loginIssuer && chain?.config.requestLog);
  const requests = requestService
    ? {
        db,
        key: dataKey,
        directory: chainDirectory(db, chain!),
        verify: verifyPerson!,
        origins: (env.S4_PASSKEY_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean),
        rpId: env.S4_PASSKEY_RP_ID || undefined,
      }
    : undefined;
  if (requests && requests.origins.length === 0) throw new Error("S4_PASSKEY_ORIGINS must list the app origins whose passkeys may sign");

  const app = buildApi({
    chain,
    allowedTargets,
    logger: true,
    loginEvents: loginSecret ? { db, secret: loginSecret, onRecorded: () => void makeWallets() } : undefined,
    events: eventKey ? { subscribers, signer: eventKey } : undefined,
    people: verifyPerson ? { db, verify: verifyPerson } : undefined,
    // Creating wallets and relaying actions costs fees: only for logged-in people, within limits.
    chainLimits: verifyPerson
      ? { verify: verifyPerson, perPersonPerHour: Number(env.S4_ACTIONS_PER_HOUR ?? 30), perDay: Number(env.S4_ACTIONS_PER_DAY ?? 2000) }
      : undefined,
    requests,
  });
  if (loginSecret) setInterval(() => void makeWallets(), 60_000);

  setInterval(async () => {
    try {
      // Requests first: a request must be on-chain no later than the help that answers it.
      if (requestService) {
        const made = await generateRotations(db, dataKey);
        const auto = await autoConfirmDue(db, dataKey);
        if (auto) app.log.info({ auto }, "rotation turns counted automatically");
        if (made) app.log.info({ made }, "rotation turns created");
        const rb = await buildRequestBatch(db, new Date());
        if (rb) app.log.info({ batch: rb.id, leaves: rb.leafCount, root: rb.root }, "request batch closed");
        const anchoredRequests = await anchorPendingRequests(db, (...a) => anchorRequests(chain!, ...a));
        if (anchoredRequests) app.log.info({ anchoredRequests }, "request batches anchored on-chain");
      }
      const batch = await buildBatch(db, new Date());
      if (batch) app.log.info({ batch: batch.id, entries: batch.entryCount, root: batch.root }, "batch closed");
      if (chain) {
        const anchored = await anchorPending(db, chain);
        if (anchored) app.log.info({ anchored }, "batches anchored on-chain");
      }
    } catch (err) {
      app.log.error(err, "batching failed; will retry next round");
    }
  }, BATCH_EVERY_MS);

  await app.listen({ host: "0.0.0.0", port: Number(env.PORT ?? 3000) });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
