# Society4

Society4 is an open-source backbone for people who help each other: a layer on top of normal life, not a second economy.

There is no token and no currency. The backbone keeps a confirmed record of who helped whom, so small groups ("circles") can share load fairly: daycare rotations, shared tools, skills and one-off help.

## Stage 1: what is being built

Phase 1 is kept lean on purpose (decided 18 Dec 2026, see [issue #72](https://github.com/geoffrey-vanmeirhaeghe/society4/issues/72)). The backbone keeps track of people, circles and contributions. How people decide or check things (voting, objections, confirming help) is up to each app for now; some of it may come back into the backbone later ([#73](https://github.com/geoffrey-vanmeirhaeghe/society4/issues/73)).

- **Person:** anyone can join. Each person gets a hidden wallet on Gnosis Chain (no seed phrases). Lost your passkey? You get back in by email. Identity plugins (Belgian eID first) check who someone is later.
- **App teams:** anyone can register an app; the core team reviews new apps afterwards and can pause one. Each team hosts its own app server, installed with one command.
- **Circles:** made in apps. A circle is a list of members plus an agreement. A member can have a stand-in, who can be a guest from outside the circle.
- **Contributions:** apps send contribution objects: the circle, who asked, who helped and the split. Each app decides how help is confirmed. Ready-made help patterns (rotation, one-to-one, one-to-many, many-to-one, offer and claim) are templates apps can use.
- **Data:** personal data stays in an encrypted database off-chain. Only fingerprints go on-chain.

The code still follows the earlier, fuller design until the phase 1 issues are built.

## Layout

- `contracts/`: smart contracts (Solidity, Foundry)
- `server/`: the app server each app team runs (TypeScript, PostgreSQL)
- `docker-compose.yml`: one-command install of the server
- `web/`: first screen designs (mock data)
- `templates/`: starting points for app teams, already connected to the backbone ([rules for app teams](templates/README.md#bring-your-own-tech-the-backbone-rules))
- `packages/`: shared theme, texts in four languages, and a stand-in login for development
- `login/`: the central "Log in with Society4" (Keycloak, passkeys only), configured as code ([details](login/README.md))

## License

[EUPL-1.2](LICENSE), the European Union Public Licence. If you share a changed version of Society4, including running it as a service for others, you share your changes under the same licence.

## Taking part

- [Charter](docs/charter/CHARTER.nl.md) (NL · [FR](docs/charter/CHARTER.fr.md) · [DE](docs/charter/CHARTER.de.md) · [EN](docs/charter/CHARTER.en.md)): who decides what, seats, elections and languages.
- [Code of conduct](docs/code-of-conduct/CODE_OF_CONDUCT.nl.md) (NL · [FR](docs/code-of-conduct/CODE_OF_CONDUCT.fr.md) · [DE](docs/code-of-conduct/CODE_OF_CONDUCT.de.md) · [EN](docs/code-of-conduct/CODE_OF_CONDUCT.en.md)).
- [Privacy standard](docs/privacy/PRIVACY.nl.md) (NL · [FR](docs/privacy/PRIVACY.fr.md) · [DE](docs/privacy/PRIVACY.de.md) · [EN](docs/privacy/PRIVACY.en.md)): the rules every app follows, and what happens when one doesn't.
- [Security](SECURITY.md): how to report a vulnerability.
- [Contributing](CONTRIBUTING.md): how to help, and the DCO sign-off.
- [RFCs](rfcs/README.md): how to propose changes to the foundations, and the [decision log](decisions/README.md).

## Try it on your computer

`dev/start.sh` starts the whole backbone (local chain, login, backbone server) and the example web app. See [dev/README.md](dev/README.md).

