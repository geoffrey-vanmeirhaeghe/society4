# Contracts

Phase 1 has one contract: the **Society4 log** (`src/Society4Log.sol`). It's the public record of which apps exist, who is in which circle, and who helped whom. (Design: issue #72.)

## What's in it

- **People appear only as Society4 numbers.** Names, email and the details of the help never go on-chain. A person gets their number when they sign up at the login; there's no wallet in phase 1.
- **Only the backbone writes.** Apps send circle updates and contribution objects to the backbone. The backbone checks them and writes one batch per window (an hour by default). Apps need no chain key and pay no fees.
- **Circle update:** app, circle, the agreement's fingerprint, members, and guests (stand-ins from outside the circle). Each update gives the full list.
- **Contribution object:** app, circle, when, the app's fingerprint of the details, who asked, who helped, and the split (one share per helper, in parts of 10,000).
- **A circle belongs to the app that made it.** No other app can update it or log help in it.
- **Windows follow each other** without gaps or overlap, and never end in the future, so nothing can be slipped in afterwards.
- **Pause:** a paused app can't write, and its earlier objects stop counting while it's paused. The admin can pause directly; the backbone does it for the admin page.
- **Admin (the core team):** chooses the backbone's key (the writer) and can pause apps, at once. A new admin must accept, so a typo can't lock the core team out. On testnet this is one key held by Geoffrey. Before mainnet it becomes a 2-of-3 safe (#59).
- **Everything is in events:** cheap to write, and anyone can read them forever.

The contract doesn't check whether help really happened. Apps decide that themselves (#68).

## Upgrades

Deploy a new version and point the backbone at it (`S4_LOG`). The old log stays readable, and nothing needs moving: the backbone keeps all objects and can write them again (see [MIGRATION.md](MIGRATION.md)).

## Deploy

`script/Deploy.s.sol` creates the log through the standard CREATE2 deployer with a fixed salt, so the same deploy key gives the same address on Chiado and on Gnosis. Running it again changes nothing. The deploy key becomes the admin.

```sh
cd contracts
export CHIADO_RPC_URL=https://rpc.chiadochain.net
# WRITER: the address of the backbone server's key.
WRITER=0x... forge script script/Deploy.s.sol --rpc-url chiado --broadcast --private-key $DEPLOY_KEY
```

It writes the address to `deployments/<chain id>.json` (10200 is Chiado, 100 is Gnosis) and prints `S4_LOG=...` for the backbone. Get test xDAI for the backbone's key from the Chiado faucet first.

**This is the test network.** Before any real use, move to Gnosis: see [MIGRATION.md](MIGRATION.md) and issue #13.

## Run the tests

Install [Foundry](https://book.getfoundry.sh/), then:

```sh
git submodule update --init --recursive
cd contracts
forge test
```
