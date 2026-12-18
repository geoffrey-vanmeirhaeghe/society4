# Run everything on your own computer

One command starts the whole Society4 backbone, connected, plus the example web app:

- a local chain with the Society4 contracts (nothing real, nothing costs money)
- the login with passkeys
- the backbone server (wallets, requests, notifications)
- the example web app from `templates/web`

## Once

Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) and [Node 22](https://nodejs.org) (the LTS installer).
Start Docker Desktop.

```sh
git clone https://github.com/geoffrey-vanmeirhaeghe/society4.git
cd society4
```

`dev/start.sh` fetches the contract libraries (git submodules) itself.

## Every time

```sh
dev/start.sh
```

The first start takes a few minutes (it builds the login and the backbone). Then open http://localhost:3000,
log in, and make a passkey with your fingerprint or face. Behind the scenes the login tells the backbone, and the
backbone makes your hidden wallet on the local chain.

| What | Where |
|---|---|
| Example app | http://localhost:3000 |
| Your Society4 account | http://localhost:8080/realms/society4/account |
| Login admin console | http://localhost:8080/admin (admin / admin) |
| Backbone | http://localhost:4100/health |
| Local chain | http://localhost:8545 |

`Ctrl+C` stops the web app. `dev/stop.sh` stops the rest; `dev/stop.sh --wipe` also deletes all accounts and data so you start fresh.

All keys and passwords here are public test values. Never use them anywhere real.
