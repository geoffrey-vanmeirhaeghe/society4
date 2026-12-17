# Society4 app templates

## Start a new app

```sh
npx create-society4-app my-app --template web     # or server, or native
```

This copies only the template you pick into a new folder, connected to the published
`@society4/*` packages. No need to clone this repository. Without any tools, use GitHub's
**Use this template** button on the `society4-template-server`, `society4-template-web` or
`society4-template-native` repositories instead.

## What's here

Starting points for app teams. Each template is already connected to the Society4 backbone and
follows the Society4 technical standards, so a new app starts out compliant.

| Template | Use it for | Status |
| --- | --- | --- |
| [`server/`](server/) | Data and service apps: an API behind "Log in with Society4" | ready |
| [`web/`](web/) (Next.js, shadcn/ui, Tailwind) | Public pages (SEO) and the web version of a logged-in app | ready |
| [`native/`](native/) (Expo, NativeWind, React Native Reusables) | iOS and Android apps | ready |

Shared building blocks live in [`../packages`](../packages):

- [`@society4/theme`](../packages/theme): one set of design tokens (colours, radius, font) for web and native. CI checks every colour pair against WCAG 2.2 AA contrast.
- [`@society4/i18n`](../packages/i18n): shared texts in Dutch, French, German and English. CI checks every language has every text.
- [`@society4/dev-login`](../packages/dev-login): a stand-in for "Log in with Society4" for local work and tests. Development only.
- [`create-society4-app`](../packages/create-society4-app): the starter command.

The packages are published to npm with versions, so app teams use them without touching this repository.

Each template opens in a ready-made dev container (`.devcontainer/template-*`), so anyone can run
it within minutes: open the repo in VS Code or GitHub Codespaces and pick the template's container.

## Bring your own tech: the backbone rules

App teams are free to choose other languages and frameworks. A Society4 app, whatever it is built
with, must:

1. **Log in with Society4.** Use the central login (OpenID Connect, authorization code with PKCE).
   No own passwords or accounts. Identify people only by their Society4 person id (`sub`).
2. **Check tokens properly.** Accept only tokens signed by the Society4 login, issued for your app
   (`aud`), and not expired.
3. **Protect privacy.** Keep personal data encrypted at rest, on EU hosting. Put only hashes and
   confirmations on-chain, never personal data. Don't log tokens or personal details.
4. **Speak the region's languages.** In Belgium: Dutch, French and German, plus English, from day one.
   Dutch is the default.
5. **Show when it's a test.** While connected to the Chiado testnet, show the TEST VERSION banner
   on every screen.
6. **Be accessible.** Meet WCAG 2.2 level AA, and check it automatically in CI.
7. **Use the shared theme** for colours and shapes, so Society4 apps feel like one family.
8. **Be open source** under EUPL-1.2, with DCO sign-off on every commit.
9. **Connect the same way.** Talk to the backbone contracts and services through the same APIs
   the templates use.
10. **Forget people who leave.** Listen for the backbone's `person.deleted` event at
   `POST /society4/events` (the server template does this in `src/events.ts`) and delete or anonymise
   what you hold about that person within 30 days.

The templates are the easiest way to meet these rules. They are a starting point, not a cage.
