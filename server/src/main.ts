// SPDX-License-Identifier: EUPL-1.2
// Entry point of the backbone: connects to PostgreSQL, sets up the tables, serves the API, and every
// hour writes what apps sent to the Society4 log on-chain.
import pg from "pg";
import type { Address, Hex } from "viem";
import { buildApi } from "./api.js";
import { buildBatch, CLOCK_MARGIN_MS, syncApps, writePending } from "./batches.js";
import { appInfo, ChainClient } from "./chain.js";
import { fromPool, migrate } from "./db.js";
import { keycloakAdmin } from "./login-events.js";
import { checkSubscribers, deliverDue, signer } from "./events.js";
import { readFileSync } from "node:fs";
import { sendDue } from "./notifications.js";
import { createRemoteJWKSet } from "jose";
import { clientTokenVerifier, personVerifier } from "./people-api.js";
import { realSenders } from "./senders.js";

const env = process.env;
const BATCH_EVERY_MS = Number(env.S4_BATCH_EVERY_MS ?? 60 * 60 * 1000);

/** The chain is optional, so the backbone can run before the log is deployed. */
function chainFromEnv(): ChainClient | undefined {
  if (!env.S4_RPC_URL) return undefined;
  const need = (name: string) => {
    const v = env[name];
    if (!v) throw new Error(`${name} is not set`);
    return v;
  };
  return new ChainClient({ rpcUrl: env.S4_RPC_URL, serverKey: need("S4_SERVER_KEY") as Hex, log: need("S4_LOG") as Address });
}

async function main() {
  const db = fromPool(new pg.Pool({ connectionString: env.DATABASE_URL }));
  await migrate(db);
  const chain = chainFromEnv();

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

  if (!loginIssuer) throw new Error("S4_LOGIN_URL (or S4_LOGIN_ISSUER) is needed: apps show who logged in with login tokens");
  if (!env.S4_ADMIN_KEY) throw new Error("S4_ADMIN_KEY is needed for the admin page (at least 32 characters)");

  const app = buildApi({
    logger: true,
    loginEvents: loginSecret ? { db, secret: loginSecret } : undefined,
    events: eventKey ? { subscribers, signer: eventKey } : undefined,
    people: verifyPerson ? { db, verify: verifyPerson } : undefined,
    apps: { db, verifyFor: clientTokenVerifier(loginIssuer, loginKeys) },
    admin: { db, key: env.S4_ADMIN_KEY, login: loginAdmin },
  });

  // Every hour: what's waiting goes on-chain first, then new apps and pauses, then the next batch.
  // A failure stops the round, so batches always land in order; the next round retries.
  let batching = false;
  setInterval(async () => {
    if (batching) return;
    batching = true;
    try {
      if (chain) await writePending(db, chain);
      if (chain) await syncApps(db, chain, appInfo);
      const batch = await buildBatch(db, new Date(Date.now() - CLOCK_MARGIN_MS));
      if (batch) app.log.info({ batch: batch.id, circles: batch.circles.length, contributions: batch.contributions.length }, "batch closed");
      if (chain) {
        const written = await writePending(db, chain);
        if (written) app.log.info({ written }, "batches written on-chain");
      }
    } catch (err) {
      app.log.error(err, "batching failed; will retry next round");
    } finally {
      batching = false;
    }
  }, BATCH_EVERY_MS);

  await app.listen({ host: "0.0.0.0", port: Number(env.PORT ?? 3000) });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
