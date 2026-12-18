# The backbone server

The backbone keeps track of who is in which circle and who helped whom, and writes it to the Society4 log on-chain once an hour. It only checks that what apps send makes sense. Whether help really happened is up to each app. (Design: issue #72.)

## What apps send

An app registers once, then calls everything else from its own server with its app key (`Authorization: Bearer s4app_...`).

| Route | What it does |
|---|---|
| `POST /apps {name, team, codeUrl, loginClient}` | Register an app. Open to anyone; the admin reviews new apps afterwards. Returns the app number and its key, **shown only once**. `loginClient` is the client id the app's users log in with. |
| `POST /app/people {token}` | A person logged in to the app: send their login token (made for the app's login client). Returns their **Society4 number**. From then on the app may name them. |
| `POST /app/circles {agreement, members, guests}` | Make a circle. `agreement` is a fingerprint (32-byte hex) of the agreement text; `members` and `guests` (stand-ins from outside) are Society4 numbers. Returns the circle number. |
| `PUT /app/circles/:id {agreement, members, guests}` | Replace the circle's agreement, members and guests. Send the whole list each time. |
| `POST /app/contributions {circle, at, requestors, contributors, split?, ref?}` | A contribution object: in this circle, at this time, these people asked and these people helped. `split` gives each helper a share in parts of 10,000 (not needed for one helper). `ref` is optional: the app's own fingerprint of the details, so the app can prove them later. Returns the receipt. |
| `GET /app/contributions/:id` | Is it on-chain yet: the batch number and its transaction. |

**What the backbone checks, and nothing more:**
- the circle was made by this app,
- every person named logged in to this app (shown once with a login token made for it),
- everyone who asked or helped is a member or guest of the circle,
- the split gives every helper a share, and the shares add up.

How the app decides that help happened (asking, offering, rotations, confirming) is the app's own business. Ready-made help patterns live in the app templates.

## What goes on-chain

Every hour, everything apps sent goes into one batch in the Society4 log (`contracts/src/Society4Log.sol`): new apps, circle updates (members and guests as Society4 numbers, the agreement fingerprint) and contribution objects. Names, email and the details of the help never go on-chain. Windows follow each other without gaps and close a minute behind the clock. A busy hour is cut into several batches. The backbone pays the fees; apps need no chain key.

A **paused** app can't send anything, and what it sent before doesn't count while it's paused. Its objects that weren't on-chain yet wait until it's resumed.

## The admin page

`/admin`, opened with `S4_ADMIN_KEY`. It lists every app (name, team, link to the code, how many people, circles and contributions), newest first, with three buttons: **reviewed**, **pause/resume**, and **new key** (for a team that lost theirs, or whose key leaked). It can also **reset an account** by Society4 number: the person's passkeys are removed and they get an email to make a new one.

## People

A person gets their Society4 number when they sign up at the login. When they delete their account, the link between them and their number is deleted here, and every app is told (`person.deleted`, with the number) so it can forget them too. The number stays in the public log, but nothing says who it was.

The backbone also keeps people's devices and notification choices (`/me/devices`, `/me/notifications`, with a login token from an app in `S4_ACCEPTED_CLIENTS`), and runs the shared event channel (`/events/public-key`).

## Settings

| Variable | What it is |
|---|---|
| `DATABASE_URL` | PostgreSQL connection. |
| `S4_ADMIN_KEY` | Opens the admin page. At least 32 characters. Required. |
| `S4_LOGIN_URL` | The Society4 login (Keycloak), e.g. `https://login.society4.be`. Required (or `S4_LOGIN_ISSUER`). |
| `S4_LOGIN_ISSUER` | The login's public address in its tokens, if it differs from `S4_LOGIN_URL`. |
| `S4_LOGIN_CLIENT_SECRET` | The backbone's own login account (for account resets and email addresses). |
| `S4_LOGIN_EVENTS_SECRET` | Shared with the login, to check its messages. At least 32 characters. |
| `S4_RPC_URL` | Gnosis (or Chiado test network) RPC. Leave empty to run without the chain. |
| `S4_SERVER_KEY` | The backbone's own key: the log's writer, holding a little xDAI for fees. |
| `S4_LOG` | The Society4 log's address. |
| `S4_ACCEPTED_CLIENTS` | Login client ids whose tokens may manage a person's devices and notifications here, comma-separated. |
| `S4_BATCH_EVERY_MS` | How often a batch closes (default one hour). |
| Event channel and notifications | `S4_EVENT_SUBSCRIBERS`, `S4_EVENTS_SIGNING_KEY`, `S4_VAPID_*`, `S4_SMTP_URL`, `S4_MAIL_FROM`: see `docker-compose.yml`. |

## Run it

```sh
S4_ADMIN_KEY=$(openssl rand -base64 32) S4_LOGIN_URL=https://login.example docker compose up -d
curl localhost:3000/health
```

Moving to another network or a new version of the log: `npm run migrate` (see `contracts/MIGRATION.md`).

## Develop

```sh
cd server
npm install
npm test
```

Tests use an in-memory PostgreSQL (PGlite), so no database is needed. The local-chain test also needs Foundry (`anvil`) and `forge build` in `contracts/`; without them it is skipped.
