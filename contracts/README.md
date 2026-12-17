# Contracts

## Identity (`src/Identity.sol`)

One record per person, with a stable id, so a lost key never means a lost history. No personal data on-chain, only ids, keys and timestamps.

**Joining**
- The core team adds the first members directly, then closes founding for good.
- After that, two members vouch for you, or an approved identity plugin (e.g. eID) admits you.

**Getting back in after losing your key**, in order of preference:
1. **Your own backup:** a backup key (printed recovery card or second device). Works at once.
2. **An identity plugin** (e.g. eID) confirms it's you. 14-day wait.
3. **Last resort:** 4 members who share real history with you confirm it's you. 14-day wait.

You always create the new key on your new device yourself; approvers never hold or choose it. During the wait, apps alert your old devices and circles, and your old key can cancel.

**Real history** means one of you vouched for the other, or the history source (circles, later; see `src/IHistory.sol`) says you share a circle or confirmed contributions.

**Fraud:** every approval is recorded. If the core team (after a circle conversation) or a plugin (that proved the real person's identity) declares a recovery fraudulent, its approvers lose their membership and the hijacked key is frozen until the real person recovers. The core team can undo the block: give membership back to approvers who were fooled, and hand a frozen account straight back to the real person on a key they made themselves.

## Hidden wallet (`src/wallet/`)

Each person's key is a small on-chain account controlled by a passkey (fingerprint or face on their phone). No seed phrase, and the account holds no money.

- The phone signs an action with its passkey. Any app server submits it and pays the network fee.
- A signed action works once, only for the exact call that was signed, and only until its deadline.
- Moving to a new phone: the old passkey signs a switch to the new one. If the old phone is lost, recovery in `Identity` moves the person to a new wallet.
- `PasskeyAccountFactory` creates one wallet per passkey, at an address known in advance.

Signatures are checked with OpenZeppelin's `WebAuthn` library.

## Circles (`src/Circles.sol`)

Small groups that help each other. A person can be in many circles.

- A Society4 member starts a circle with an agreement. The text lives off-chain; only its fingerprint is stored.
- Circle members invite people; the invited person accepts, which means agreeing to the current agreement.
- Changing the agreement is a poll that needs two thirds of its voters. The voters are the members when the poll opens; people who join later don't vote on it and don't change the threshold. One poll at a time.
- A voter who leaves: their vote counts until they leave. Once everyone still in the circle has voted, the seats of those who left go to the winning side. On a tie they go to neither side and the poll restarts with the current members.
- A poll ends early as soon as the outcome is certain.
- Up to 50 members per circle.
- Everyone who was in a circle at the same time shares history, also after leaving. `Identity` uses this to decide who may confirm a recovery.

## Contribution log (`src/ContributionLog.sol`)

A record of who helped whom, built to scale to millions of people.

- An app team registers its app and the key its server uses.
- The app server collects entries ("in this circle, Bob helped Carol", plus a fingerprint of the details) and puts one fingerprint (Merkle root) per time window on-chain. Windows can't overlap or be in the future.
- Any entry can be proven against its batch fingerprint.
- The person who was helped has 7 days to object. Silence counts as yes.
- An objection needs a reason (its text stays off-chain). It puts only that entry on hold.
- When a helper collects as many objections in a circle as the app team's threshold (default 3), apps are told to start a circle conversation. No automatic punishment.
- The objector can withdraw an objection; the entry then counts as confirmed.
- Every entry names its request. It only counts when the request log proves the person helped asked for it, before the help was logged, and when both people were in the circle.

## Request log (`src/RequestLog.sol`)

Proof that help was asked for. The shared request service (run by the core team) puts one fingerprint per time window on-chain, with one leaf per person who asked. Only the core team can move the service to a new key.

## Deploy

`script/Deploy.s.sol` creates all contracts through the standard CREATE2 deployer with a fixed salt. With the same deploy key they land on **the same addresses on Chiado and on Gnosis**, and so does every person's hidden wallet. Running it again changes nothing.

The deploy key becomes the core team's admin key. Keep it safe (a hardware wallet is best) and use the same one for the real network later.

```sh
cd contracts
export CHIADO_RPC_URL=https://rpc.chiadochain.net
# REQUEST_SERVER: the address of the backbone server's key (it anchors requests).
REQUEST_SERVER=0x... forge script script/Deploy.s.sol --rpc-url chiado --broadcast --private-key $DEPLOY_KEY
```

It writes the addresses to `deployments/<chain id>.json` (10200 is Chiado, 100 is Gnosis) and prints the `S4_...` settings for the server. Get test xDAI for the deploy key and the server key from the Chiado faucet first.

**This is the test network.** Before any real use, move to Gnosis: see [MIGRATION.md](MIGRATION.md) and issue #13.

## Run the tests

Install [Foundry](https://book.getfoundry.sh/), then:

```sh
git submodule update --init --recursive
cd contracts
forge test
```
