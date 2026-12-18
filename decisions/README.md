# Decision log

Accepted decisions about Society4's foundations, newest first. Each line links to the RFC or the discussion where it was decided.

| Date | Decision | Where |
|---|---|---|
| 2026-12-18 | Circles: the backbone only provides building blocks and each app decides which it uses (fix plan D1, D2). Polls close after 14 days and then count only the votes cast; a removal poll (two thirds, with a written reason, the person concerned doesn't vote, voting no keeps them); joining rules (any member, two thirds, everyone; only ever stricter); guests from outside who can help but not ask or vote. | Founder decision, fix plan D1 and D2 |
| 2026-12-18 | Account safety: only the 4 or 5 recovery approvers a person names can approve (replaces "4 members with shared history"); backup recovery waits 48 hours; key changes and approver changes wait 14 days; everything can be cancelled and alerts the owner; a recovery wipes and locks the backup for 14 days; a fraud ruling freezes first and approvers are judged one by one. | Founder decision, fix plan D3 |
| 2026-12-16 | Privacy and security: GDPR basics for every app; hosting region set per instance (Belgian instance: EU); analytics only to improve apps (PostHog, EU or self-hosted), no ad or tracking tools; apps own their databases; basic profile on the central login; one opt-in sharing switch for apps in shared circles with per-app opt-out; shared event channel apps must obey; enforcement in three levels (severe, moderate, minor) with public rulings and appeal by RFC; SECURITY.md and automatic dependency scans. | Founder decision |
| 2026-12-16 | Governance foundations: EUPL-1.2 license, DCO sign-off (no CLA), Contributor Covenant 2.1 in NL/FR/DE/EN, RFC process, charter with subsidiarity, growing odd number of seats, voting from 1,000 members, ~5% public-vote threshold, language policy. | Founder decision, this pull request |
| 2026-12-16 | Every logged contribution starts from a request; recurring help (rotations) creates its requests automatically; silence counts as yes only inside a request. | Founder decision |
| 2026-12-16 | Account recovery: own backup first, then an identity plugin (e.g. eID), then 4 members with shared history; 14-day wait; fraud can be undone by the core team. | Founder decision |
| 2026-12-16 | Circle agreement changes need two thirds of the members at the moment a poll opens; newcomers don't vote on open polls; a leaver's seat goes to the winning side, a tie restarts the poll. | Founder decision |
| 2026-12-16 | Stack: Solidity on Gnosis Chain, passkey wallets with fees paid by app servers, TypeScript server with encrypted PostgreSQL, mobile web app. No token or currency. | Founder decision |
