// SPDX-License-Identifier: EUPL-1.2
// Makes infra/.env with fresh random secrets, once. Run on the server (Node 22, no packages needed):
//   docker run --rm -v "$PWD":/w -w /w node:22-alpine node make-env.mjs society4.be you@example.org
// It never overwrites an existing .env.
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";

const [domain, email] = process.argv.slice(2);
if (!domain || !email) {
  console.error("usage: node make-env.mjs <domain> <email for https certificates>");
  process.exit(2);
}
if (existsSync(".env")) {
  console.error(".env already exists; not touching it");
  process.exit(1);
}
const secret = (n = 32) => randomBytes(n).toString("hex");
const ed = generateKeyPairSync("ed25519").privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
const vapid = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const pub = vapid.publicKey.export({ format: "jwk" });
const vapidPublic = Buffer.concat([Buffer.from([4]), Buffer.from(pub.x, "base64url"), Buffer.from(pub.y, "base64url")]).toString("base64url");
const vapidPrivate = vapid.privateKey.export({ format: "jwk" }).d;

const env = `# Society4 backbone settings. Secret: never commit this file.
DOMAIN=${domain}
ACME_EMAIL=${email}

POSTGRES_PASSWORD=${secret()}
LOGIN_DB_PASSWORD=${secret()}
LOGIN_ADMIN_PASSWORD=${secret()}
S4_ADMIN_KEY=${secret()}
S4_LOGIN_EVENTS_SECRET=${secret()}
S4_LOGIN_CLIENT_SECRET=${secret()}
S4_EVENTS_SIGNING_KEY=${ed}
S4_VAPID_PUBLIC_KEY=${vapidPublic}
S4_VAPID_PRIVATE_KEY=${vapidPrivate}

# Fill in after deploying the log (contracts/README.md). Until then the backbone runs without the chain.
# Chiado (test network): S4_RPC_URL=https://rpc.chiadochain.net
S4_RPC_URL=
S4_SERVER_KEY=
S4_LOG=

# Login client ids whose tokens may manage a person's devices and notifications here, comma-separated.
S4_ACCEPTED_CLIENTS=
# Set to 1 once config/subscribers.json lists the apps that hear about shared events.
S4_EVENT_SUBSCRIBERS=
# Email for important notifications (an EU provider), e.g. smtps://user:pass@smtp.example.eu:465
S4_SMTP_URL=
S4_MAIL_FROM=
`;
writeFileSync(".env", env, { mode: 0o600 });
console.log(`.env written for ${domain}. Keep S4_ADMIN_KEY in your password manager: it opens the admin page.`);
