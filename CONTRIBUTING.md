# Contributing to Society4

Thank you for helping. Society4 is a commons: anyone can contribute.

## Ground rules

- Follow the code of conduct: [NL](docs/code-of-conduct/CODE_OF_CONDUCT.nl.md) · [FR](docs/code-of-conduct/CODE_OF_CONDUCT.fr.md) · [DE](docs/code-of-conduct/CODE_OF_CONDUCT.de.md) · [EN](docs/code-of-conduct/CODE_OF_CONDUCT.en.md).
- Code and technical docs are in English. Anything people see in an app, or formal and user-facing documents, must be in Dutch, French, German and English (see the [charter](docs/charter/CHARTER.en.md#6-languages)).
- Contributions are licensed under the [EUPL-1.2](LICENSE).

## Sign off your commits (DCO)

We use the [Developer Certificate of Origin](https://developercertificate.org/) instead of a contributor agreement. By signing off, you confirm you have the right to submit your work under the project's license.

Add a sign-off line to every commit:

```sh
git commit -s -m "Your message"
```

This adds `Signed-off-by: Your Name <you@example.org>`. A check on every pull request fails if a commit is missing it. To fix the last commit: `git commit --amend -s --no-edit`.

## Small changes

Bug fixes, tests, docs and small improvements: open a pull request. Keep it small and focused, and explain the change in plain language.

## Bigger changes: RFCs

Changes to the foundations (the backbone contracts, shared rules every app follows, the charter, the license) go through an RFC first. See [rfcs/](rfcs/README.md).

App teams decide about their own apps and don't need an RFC for that.

## Running things locally

- Contracts: see [contracts/README.md](contracts/README.md).
