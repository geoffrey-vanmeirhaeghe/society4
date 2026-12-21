# Emergency plan: the admin keys

> **Being simplified.** On 18 Dec 2026 the phase 1 backbone was simplified ([#72](https://github.com/geoffrey-vanmeirhaeghe/society4/issues/72)): no vouching, email recovery, circles as member lists plus an agreement, contribution objects without objections, open app registration, and instant admin actions. This page still describes the code as it is today, which will change as those issues are built.

One page on who controls the backbone, and what to do when something goes wrong.

## Who controls what

- **The admin** is a 2-of-3 safe (a Safe multisig on Gnosis). Any 2 of its 3 keys can act; one key alone can do nothing.
- **For now, Geoffrey holds all three keys** (decided 18 December 2026). They are ordinary keys, not hardware keys, each kept in a different place: for example one on his phone, one on his laptop, and one written on paper in a safe place.
- The admin can: approve identity plugins, rule on fraud, restore frozen accounts, choose reviewers, approve apps while there are no reviewers, pause apps, and move the request service key.
- **Big changes wait 7 days in public:** a new admin, a new identity plugin, and a new request service key. Anyone can see them coming on-chain, and the admin can cancel during the wait. Switching a plugin off and pausing an app work at once.

## Setting it up (once)

1. Create a Safe on Gnosis (or Chiado while testing) with the three keys as owners and a threshold of 2.
2. With the current admin key, call `Identity.setAdmin(<safe address>)`.
3. After 7 days, anyone calls `Identity.acceptAdmin()`. From then on, admin actions go through the Safe.

## When something goes wrong

| What happened | What to do |
|---|---|
| One key is lost | Nothing breaks: the other two still act. With them, replace the lost key in the Safe's owners. |
| One key may be stolen | Same: with the other two, remove it from the Safe at once. One key alone can't do anything. |
| Two keys are lost or stolen | Move fast: with any two keys still in your hands, replace the owners. If an attacker holds two, they can propose a new plugin or admin, but it waits 7 days in public: warn members and the reviewers, and move people's recovery to their own backups. |
| An identity plugin's key leaks | Switch the plugin off at once (`setPlugin(plugin, false)`). Then check recent recoveries it approved, and declare fraud where needed. |
| The request service key leaks | Propose a new key (`RequestLog.setServer`); it takes over after 7 days. Meanwhile, stop the backbone server so it anchors nothing. |
| An app breaks the rules | Pause it at once (`ContributionLog.setAppStatus(app, Paused)`), then let the reviewers decide. |
| Geoffrey is unavailable | **Not covered yet**: with all three keys in one person's hands, nobody else can act. Revisit this when the council forms, by giving one or two keys to other people. |

## Before mainnet

Everything here runs on the Chiado test network. Before any real use: an independent security review, then the move to Gnosis mainnet (see `contracts/MIGRATION.md`), with this safe as admin from the first day.
