# Moving to the real network

> **Being simplified.** On 18 Dec 2026 the phase 1 backbone was simplified ([#72](https://github.com/geoffrey-vanmeirhaeghe/society4/issues/72)): no vouching, email recovery, circles as member lists plus an agreement, contribution objects without objections, open app registration, and instant admin actions. This page still describes the code as it is today, which will change as those issues are built.

Chiado is only for testing. Before any real use, the backbone moves to Gnosis (issue #13). Chiado can also be reset, which needs the same steps.

## What moves

Everything public on-chain, keeping every number the same:

- people (key, membership, when they joined, backup key, frozen or not, named recovery approvers), vouches, identity plugins
- circles, their agreement fingerprint and joining rule, and every join and leave in the order it happened (so shared history stays exactly the same)
- request fingerprints and contribution fingerprints, with their original times (so the 7 days to object keep their meaning)
- app review status (pending, active, paused, closed), objections that are still standing, and entries a circle conversation decided don't count

Not moved: open polls and removal polls (they restart), open invites, guests, recoveries, key changes and approver changes in progress (they restart), and anything already withdrawn. Off-chain data stays in each app's own database; batch numbers don't change, so it keeps pointing at the right place.

Hidden wallets need no moving: the wallet factory has the same address on both networks, so each passkey's wallet has the same address too. It is created on the new network the first time it's used. (Someone who switched to a new passkey on the test network signs once with their old one, or uses recovery.)

## How it stays honest

Importing is only possible on a fresh deployment, only by the core team, and it is **closed for good** at the end. A normal deployment closes it right away. Anyone can take a snapshot of both networks and compare them.

## Steps

```sh
# 1. Take a snapshot of the old network (public data only).
cd server && npm run build
npm run migrate -- snapshot --rpc $CHIADO_RPC_URL --deployment ../contracts/deployments/10200.json --out snapshot.json

# 2. Deploy on Gnosis with the same deploy key, keeping importing open.
cd ../contracts
KEEP_IMPORT_OPEN=true REQUEST_SERVER=0x... forge script script/Deploy.s.sol --rpc-url gnosis --broadcast --private-key $DEPLOY_KEY

# 3. Copy the snapshot over. This closes importing at the end. Safe to run again if it stops halfway.
cd ../server
ADMIN_KEY=$DEPLOY_KEY npm run migrate -- replay --rpc $GNOSIS_RPC_URL --deployment ../contracts/deployments/100.json --snapshot snapshot.json

# 4. Check: the new network must match the snapshot exactly.
npm run migrate -- verify --rpc $GNOSIS_RPC_URL --deployment ../contracts/deployments/100.json --snapshot snapshot.json
```

Then point the servers at Gnosis (`S4_RPC_URL` and the addresses from `deployments/100.json`), stop anchoring on Chiado, and the TEST VERSION banner disappears by itself.

Before step 2, the contracts get an independent security review and a small pilot (decided 16 Dec).
