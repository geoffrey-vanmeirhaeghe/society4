# Security policy

## Reporting a vulnerability

Please **don't open a public issue** for a security problem.

- Report it privately through GitHub: **Security → Report a vulnerability** on this repository.
- Email: to be set (see issue #10). Until then, use the GitHub form above.

Please include what you found, how to reproduce it, and what an attacker could do with it.
You can write in Dutch, French, German or English.

## What happens next

- We confirm we received your report within **3 working days**.
- We keep you updated while we fix it, and credit you when the fix is public (unless you'd rather not).
- If personal data was exposed, the affected people and the core team are told within **72 hours**,
  as the [privacy standard](docs/privacy/PRIVACY.en.md) requires.
- Severe problems in an app can lead to the app being paused or closed
  ([charter, section 8](docs/charter/CHARTER.en.md#8-enforcing-the-rules-on-apps)).

## Scope

The smart contracts, the app server, the templates and shared packages in this repository.
Contracts on the Chiado testnet are for testing only (see issue #13); please still report problems there.

## Automatic checks

- Dependabot watches every package folder for vulnerable dependencies and proposes updates.
- Every pull request runs GitHub's dependency review, which blocks new dependencies with known
  high-severity vulnerabilities.
- Every pull request, and a weekly run, also checks runtime dependencies with `npm audit` and fails on
  known high-severity vulnerabilities.
