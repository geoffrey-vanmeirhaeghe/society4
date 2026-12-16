# App screens

A mobile web app (React + Vite), in Dutch by default (`?lang=en` for English; all text is in `src/i18n.ts`). For now the screens show example data; the next step connects them to the app server.

| | | |
|---|---|---|
| ![Welcome](../docs/screens/1-welcome.png) | ![Waiting for vouches](../docs/screens/2-vouches.png) | ![Your circles](../docs/screens/3-home.png) |
| ![A circle](../docs/screens/4-circle.png) | ![Log help](../docs/screens/5-log.png) | ![Something's not right](../docs/screens/6-object.png) |

```sh
cd web
npm install
npm run dev           # open the app
npm run screenshots   # refresh docs/screens (needs Chrome)
```

Open a single screen with `?screen=welcome|vouches|home|circle|log|object`.
