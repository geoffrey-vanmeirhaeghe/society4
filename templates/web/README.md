# Template: Society4 web app (Next.js)

One Next.js app for both:

- **Public pages** (`/nl`, `/fr`, `/de`, `/en`): pre-rendered for search engines, with `hreflang`
  links, a sitemap and robots rules. This is where people find your app.
- **The logged-in app** (`/<lang>/app/...`): behind "Log in with Society4", never indexed.

Built with shadcn/ui components (Radix underneath), Tailwind CSS v4 and the shared Society4 theme
(`@society4/theme`). The example screens are the daycare screens with mock data.

## What's already done for you

- **Log in with Society4** (OpenID Connect, code flow with PKCE) runs on the server. The browser
  only gets an encrypted, http-only session cookie; tokens never reach browser JavaScript.
  `getSession()` gives you the person's Society4 id, name and an access token for your app server.
- **Four languages**: every page lives under a language. `/` goes to the language chosen before,
  or the browser's, or Dutch. Shared texts come from `@society4/i18n`; this app's texts are in
  `src/messages/*.json` (same keys in every file).
- **Accessibility (WCAG 2.2 AA)**: skip link, visible focus, 44px touch targets, real labels,
  checked colour contrast, light and dark mode. `npm run test:a11y` runs axe on every page, in all
  four languages, in light and dark mode. CI runs it on every change.
- **Security headers** and no tracking.

## Run it in five minutes

**Dev container (easiest):** open the repository in VS Code or Codespaces and choose
"Society4 template: web (Next.js)". The stand-in login starts by itself. Then `npm run dev` and open
http://localhost:3000. Log in as one of the test people.

**Plain Node 22:** start `node ../../packages/dev-login/server.js`, then
`cp .env.example .env.local && npm ci && npm run dev`.

## Make it yours

- Public pages: `src/app/[locale]/page.tsx`. App pages: `src/app/[locale]/app/`.
- Add shadcn components with `npx shadcn@latest add <component>` (`components.json` is set up).
  Use theme colours (`bg-primary`, `text-muted-foreground`, ...) rather than raw colours.
- Replace `src/lib/mock.ts` with calls to your app server (see `templates/server`), sending
  `session.accessToken` as a Bearer token.
- Before shipping: `npm run build && npm run test:a11y`.
- Screenshots for docs: `npm run screenshots` (after a build).

Read the [backbone rules](../README.md#bring-your-own-tech-the-backbone-rules) before you ship.
