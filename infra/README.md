# Running the Society4 backbone

One small server in the EU runs everything central: the login, the backbone server and its database,
with https in front. About EUR 10 a month on Hetzner (a CX33 with daily backups), well within the EUR 20 budget.

| Piece | What it is |
|---|---|
| `tofu/` | The server, its firewall and its backups, as code ([OpenTofu](https://opentofu.org)). |
| `compose.prod.yml` | What runs on it: Caddy (https), the login (Keycloak), the backbone server, PostgreSQL. |
| `Caddyfile` | `login.<domain>` and `api.<domain>`. The login's admin console and the internal login messages are not reachable from the internet. |
| `make-env.mjs` | Makes the secrets, once, on the server itself. They never leave it. |

**This runs on the Chiado test network until the move to Gnosis** (see `contracts/MIGRATION.md` and issue #13).
Apps show a TEST VERSION banner until then.

## Another region or another provider

The region is a setting, not a rule baked into the code. The Belgian instance keeps it to the EU; a fork for another
region changes two lines in `tofu/terraform.tfvars` (`allowed_locations` and `location`).

Only `tofu/` is Hetzner-specific (about 100 lines). Everything that runs (`compose.prod.yml`, `Caddyfile`, `make-env.mjs`)
works on any Linux server with Docker, from any provider, or on your own hardware: skip step 1 and start at step 2.

## 1. Create the server (on your computer)

You need a Hetzner Cloud account, an API token (Hetzner console > your project > Security > API tokens, read and write),
OpenTofu, and an SSH key.

```sh
cd infra/tofu
cp terraform.tfvars.example terraform.tfvars   # put your SSH public key in it
export HCLOUD_TOKEN=...
tofu init
tofu apply
```

It prints the server's addresses. Keep the `terraform.tfstate` file safe (it's how OpenTofu knows the server exists); it holds no passwords.

## 2. Point your domain at it

At your domain provider, add A (and AAAA) records for `login.<domain>` and `api.<domain>` pointing to the printed addresses.

## 3. Start it (on the server)

```sh
ssh root@<ipv4>
cd /opt/society4/infra
docker run --rm -v "$PWD":/w -w /w node:22-alpine node make-env.mjs <domain> <email for certificates>
```

**Put `S4_ADMIN_KEY` from `.env` in your password manager.** It opens the backbone's admin page.

Deploy the log on Chiado (`contracts/README.md`), then fill `S4_LOG` and the server key into `.env`. Then:

```sh
docker compose -f compose.prod.yml --env-file .env up -d --build --wait
docker compose -f compose.prod.yml --env-file .env run --rm login-apply
```

Check: `https://api.<domain>/health` says ok, and `https://login.<domain>/realms/society4/account` lets you sign up with a passkey.

Passkeys are made for `<domain>` itself, so every Society4 app on a subdomain (like `daycare.<domain>`) can use them.

## Updating

```sh
cd /opt/society4 && git pull
cd infra && docker compose -f compose.prod.yml --env-file .env up -d --build --wait
docker compose -f compose.prod.yml --env-file .env run --rm login-apply
```

## The login's admin console

It is closed to the internet. Open it through an SSH tunnel from your computer:

```sh
ssh -L 8080:127.0.0.1:8080 root@<ipv4>
```

Then browse to http://localhost:8080/admin. The admin password is `LOGIN_ADMIN_PASSWORD` in `.env`.

## The backbone's admin page

New apps to review, pause, new app keys and account resets. It is closed to the internet too:

```sh
ssh -L 4100:127.0.0.1:4100 root@<ipv4>
```

Then browse to http://localhost:4100/admin and enter `S4_ADMIN_KEY` from `.env`.

## Backups

Hetzner keeps a daily copy of the whole server for 7 days. To restore, pick one in the Hetzner console.

## What's checked automatically

On every change, CI validates the OpenTofu files, starts this whole stack on a test machine with fresh secrets,
configures the login, and checks over https that the backbone answers, the login publishes its settings,
and the private doors (admin console, admin page, login messages) are shut.
