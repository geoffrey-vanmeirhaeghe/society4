# Template: Society4 app server

A barebones TypeScript server (Fastify) that is already connected to the Society4 backbone:

- **Log in with Society4:** routes marked `preHandler: requireLogin` only let in people with a valid
  Society4 token for this app. The server never handles passwords or passkeys.
- **Four languages:** answers in Dutch, French, German or English (`?lang=`, the person's own
  setting, or the browser language; Dutch by default). Texts come from `@society4/i18n`.
- **Privacy defaults:** no request bodies or tokens in logs, `nosniff` and `no-referrer` headers.

## Run it in five minutes

**Dev container (easiest):** open the repository in VS Code or Codespaces and choose
"Society4 template: server". The stand-in login starts by itself. Then:

```sh
npm run dev
# get a token for a test person and call the protected route
TOKEN=$(curl -s "localhost:4000/dev/token?person=dev-chloe&audience=my-app" | node -pe 'JSON.parse(require("fs").readFileSync(0)).access_token')
curl localhost:3000/me -H "authorization: Bearer $TOKEN"
```

**Docker:** `docker compose up --build` in this folder.

**Plain Node 22:** start `node ../../packages/dev-login/server.js`, copy `.env.example` to your
environment, then `npm ci && npm run dev`.

## Make it yours

- Add routes in `src/app.ts`. Put `preHandler: requireLogin` on anything personal; `req.person.id`
  is the Society4 person id.
- Add your own texts to your app (all four languages), or propose shared ones to `@society4/i18n`.
- Settings are environment variables (see `.env.example`). `SOCIETY4_AUDIENCE` is your app's client
  id at the Society4 login.
- Tests: `npm test`. They prove login checks and languages work; keep them green.

Read the [backbone rules](../README.md#bring-your-own-tech-the-backbone-rules) before you ship.
