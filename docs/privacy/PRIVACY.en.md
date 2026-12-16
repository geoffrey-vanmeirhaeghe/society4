# Society4 privacy standard

[Nederlands](PRIVACY.nl.md) · [Français](PRIVACY.fr.md) · [Deutsch](PRIVACY.de.md) · English

Every Society4 app follows these rules. They build on the GDPR. Breaking them has consequences, set out in the [charter, section 8](../charter/CHARTER.en.md#8-enforcing-the-rules-on-apps).

## 1. GDPR basics

- **Collect only what's needed** for the app to work.
- **Delete on request.** When a person asks, their data is deleted from the app.
- **Report breaches within 72 hours** to the core team and to the people affected, and to the data protection authority where the GDPR requires it.
- **Encrypt stored personal data**, and use encrypted connections (HTTPS) everywhere.
- **Nothing personal on-chain.** Only fingerprints (hashes) and confirmations go on the blockchain.

## 2. Where data lives

- The hosting region is a setting of each Society4 instance. **The Belgian instance requires hosting in the EU** (or under the GDPR). Forks decide for themselves.
- **Each app owns its own database.** There is no central database of everyone's data.

## 3. Analytics

- Analytics are only allowed to **improve apps**, never for commercial use.
- The standard tool is **PostHog, hosted in the EU or self-hosted.**
- **No advertising or tracking tools.**

## 4. The Society4 account

The central login carries a basic profile: **name, photo, language and contact preference.** Apps get these only when the person logs in to them.

## 5. Sharing between apps

- Apps don't share data by default.
- One opt-in switch, **"let the apps I use share data"**, lets apps where the person is in a circle exchange **standard shared types only**: profile, schedule, requests and circle membership.
- The consent screen lists **exactly which types** are shared.
- An overview page shows every app with access, and the person can **opt out per app** at any time.

## 6. Shared events

Apps listen to a shared event channel and **must obey it**. For example, when a person is deleted, every app deletes that person's data.

*Sections 5 and 6 are built as part of the shared services. Until then, apps share nothing.*
