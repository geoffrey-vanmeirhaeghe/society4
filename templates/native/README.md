# Template: Society4 app for iOS and Android (Expo)

An Expo (React Native) app, connected to the Society4 backbone, with:

- **NativeWind** (Tailwind for React Native) using the shared Society4 theme: the same colours as
  the web template, following the phone's light or dark setting.
- **React Native Reusables**-style components (`src/components/ui`): the shadcn/ui approach for
  native, built on `@rn-primitives`.
- **Log in with Society4**: OpenID Connect with PKCE in the system browser (`expo-auth-session`).
  Tokens are kept in the phone's secure storage (Keychain / Keystore).
- **Four languages**: starts in the phone's language (Dutch if it isn't one of the four), switchable in the app.
- **TEST VERSION banner** on every screen while connected to the Chiado testnet.
- The daycare screens with mock data (home, circle with tabs, log help, "something's not right").

## Accessibility (WCAG 2.2 AA)

Automated, in CI:
- `npm test`: every screen in all four languages: each button, link, tab and choice has a role and
  a name a screen reader can say, each screen has a heading, text fields have labels, no raw text keys.
- `npm run lint`: the React Native accessibility lint rules.
- Colour contrast of the shared theme is tested in `packages/theme`.

By hand, before a release: try every screen with VoiceOver (iOS) and TalkBack (Android), and with
the largest text size. Automated tests can't judge reading order or whether text still fits.

## Run it in five minutes

1. `npm ci` and `cp .env.example .env`.
2. Start the stand-in login: `node ../../packages/dev-login/server.js`.
3. `npx expo start` and open the app in Expo Go (scan the QR code) or an emulator.

In the dev container ("Society4 template: native (Expo)") the tests and lint run out of the box;
use `npx expo start --tunnel` to reach a phone from there.

## Make it yours

- Screens live in `app/` (expo-router: one file per screen).
- Replace `src/lib/mock.ts` with calls to your app server (see `templates/server`), sending
  `session.accessToken` as a Bearer token.
- Add texts to `src/messages/*.json` (all four files, same keys).
- `npm run bundle` checks that the iOS and Android bundles build.

Read the [backbone rules](../README.md#bring-your-own-tech-the-backbone-rules) before you ship.
