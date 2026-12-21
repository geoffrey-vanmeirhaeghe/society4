# Contracts

## Identity (`src/Identity.sol`)

One record per person, with a stable id, so a lost key never means a lost history. No personal data on-chain, only ids, keys and timestamps.

**Joining**
- The core team adds the first members directly, then closes founding for good.
- After that, two members vouch for you, or an approved identity plugin (e.g. eID) admits you.
- **The open door (21 Dec 2026):** the backbone server is an identity plugin that admits everyone who signs up, so in practice anyone can join. Vouching stays available for apps that want it. The same plugin handles **email recovery**: it approves a recovery onto a new passkey of the same login account (made after the login's email link), with the usual 14-day wait, alert and cancel. See `server/src/open-door.ts`. No contract changes were needed.

**Getting back in after losing your key**, in order of preference:
1. **Your own backup:** a backup key (printed recovery card or second device). 48-hour wait.
2. **An identity plugin** (e.g. eID) confirms it's you. 14-day wait.
3. **Last resort:** 4 of the 4 or 5 approvers you named yourself confirm it's you. 14-day wait. Nobody else can approve. If you named nobody, you rely on your backup or a plugin.
4. **When all else fails:** the core team checks who you are (for example in person) and confirms the request (`approveRecoveryByCore`). Same 14-day wait, same alert, and your old key can cancel it.

You always create the new key on your new device yourself; approvers never hold or choose it.

**Everything that changes who controls an account waits and can be cancelled:** a recovery, a backup recovery, a key change (14 days) and a change to your list of approvers (14 days; your first list counts at once). Your current key can stop all of it with one call (`cancelRecovery`). The backbone server alerts you by push and email when such a change starts (`server/src/account-alerts.ts`). A bare recovery request doesn't alert, because anyone can make one; the first approval does.

**The admin (core team)** is meant to be a 2-of-3 safe (see `docs/operations/emergency-plan.md`). A new admin and a new identity plugin only count after a 7-day public wait (`acceptAdmin`, `activatePlugin`); switching a plugin off works at once.

**After a recovery** the old backup key is wiped, and no new one can be set for 14 days, so a hijacker can't plant one of their own.

**Fraud:** every approval is recorded. If the core team, or the plugin that approved it, declares a recovery fraudulent, the account is frozen at once and its backup wiped. A backup key can never lift that freeze. Approvers keep their membership until the core team has heard them: it then takes membership away from each complicit approver separately (`revokeApprover`). The core team can also give membership back, and hand a frozen account straight back to the real person on a key they made themselves.

## Hidden wallet (`src/wallet/`)

Each person's key is a small on-chain account controlled by a passkey (fingerprint or face on their phone). No seed phrase, and the account holds no money.

- The phone signs an action with its passkey. Any app server submits it and pays the network fee.
- A signed action works once, only for the exact call that was signed, and only until its deadline.
- Moving to a new phone: the old passkey signs a switch to the new one. It takes effect after **48 hours** (`completePasskeyChange`), the owner is alerted, and the old passkey can cancel it (`cancelPasskeyChange`). If the old phone is lost, recovery in `Identity` moves the person to a new wallet.
- `PasskeyAccountFactory` creates one wallet per passkey, at an address known in advance.

Signatures are checked with OpenZeppelin's `WebAuthn` library.

## Circles (`src/Circles.sol`)

Small groups that help each other. A person can be in many circles.

- A Society4 member starts a circle with an agreement. The text lives off-chain; only its fingerprint is stored.
- Circle members invite people; the invited person accepts, which means agreeing to the current agreement. How many members must say yes first is the circle's **joining rule**: any one member, two thirds, or everyone (the default). The app the circle is made in picks the rule. Changing it later, either way, needs a yes from two thirds of the members within 14 days.
- Changing the agreement is a poll that needs two thirds of its voters. The voters are the members when the poll opens; people who join later don't vote on it and don't change the threshold. One poll at a time.
- A voter who leaves: their vote counts until they leave. Once everyone still in the circle has voted, the seats of those who left go to the winning side. On a tie they go to neither side and the poll restarts with the current members.
- A poll ends early as soon as the outcome is certain. Every poll closes after **14 days**; then it passes if at least half of the voters voted and two thirds of those said yes. Below that turnout the old agreement stays. A silent member can't block a circle, and one vote can't rewrite it.
- **Removing someone** is a poll too: a member opens it with the fingerprint of a written reason; two thirds of the other members remove them (or, after 14 days, two thirds of the votes cast if at least half of the other members voted). The person concerned doesn't vote. Voting no keeps them, and then nobody can open a new removal vote about them for 90 days. Whether, and when, an app offers this (for example only after agreed terms were missed) is up to the app.
- **Guests:** a member can add a Society4 member from outside as a guest, for example to stand in for someone. Adding or extending a guest needs the same yeses as the joining rule. A guest can see requests and help, and their help counts while they're a guest (plus one day of grace), but they can't ask, vote, or build shared history. The app sets the longest stay when the circle is made (default 90 days). Changing it, up to the app's limit, needs two thirds of the members, like the joining rule.
- Up to 50 members per circle.
- Everyone who was in a circle at the same time shares history, also after leaving (`hasHistory`). Apps can use this; recovery doesn't, since it only accepts approvers you named.

## Contribution log (`src/ContributionLog.sol`)

A record of who helped whom, built to scale to millions of people.

- An app team registers its app and the key its server uses. The owner can hand the app over to another member.
- **An app can only log once it is approved.** Automatic checks come first (open source and public code, a build that matches it, limited permissions). Then the reviewer pool (`src/ReviewerPool.sol`, a system app) decides: any 2 trusted reviewers approve or resume an app, any 1 can pause it at once (the pause lapses after 72 hours unless a second reviewer confirms it), and closing it for good takes 2. Until the pool has reviewers, the core team approves. The core team can always pause. A paused app can't log. A closed app can't log again, but what it logged before it was closed still counts.
- The app server collects entries ("in this circle, Bob helped Carol", plus a fingerprint of the details) and puts one fingerprint (Merkle root) per time window on-chain. Windows can't overlap or be in the future.
- Any entry can be proven against its batch fingerprint.
- The person who was helped has 7 days to object. Silence counts as yes.
- An objection needs a reason (its text stays off-chain). It puts only that entry on hold.
- When a helper collects as many objections in a circle as the app team's threshold (default 3, always between 2 and 5), apps are told to start a circle conversation. No automatic punishment. Objections are also counted per objector, so the conversation can look at both sides.
- The objector can withdraw an objection; the entry then counts as confirmed.
- Or the circle talks it through and the app server writes down the outcome (`settleObjection`, with a fingerprint of the written outcome): the entry then counts, or it never counts. Either way the hold ends, so nobody's turns stay on hold forever.
- Every entry names its request. It only counts when the request log proves the person helped asked for it, before the help was logged, and when both people were in the circle (the helper may also be a guest of the circle).
- Help you "gave" yourself never counts. Counting tools count one entry per helper, person helped and request (`countKey`), however often an app logged it.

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
