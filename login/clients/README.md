# Apps that may use the Society4 login

Every app that lets people "Log in with Society4" has one file here. To add your app,
open a pull request with a file like this (`clients/my-daycare.json`):

```json
{
  "clientId": "my-daycare",
  "name": "Daycare",
  "description": "Rotations for small daycare circles.",
  "publicClient": true,
  "standardFlowEnabled": true,
  "redirectUris": ["https://daycare.example.be/api/auth/callback", "be.example.daycare://*"],
  "webOrigins": ["+"],
  "postLogoutRedirectUris": ["https://daycare.example.be/*"]
}
```

The core team reviews it against the backbone rules (templates/README.md) and merges it.
`login/apply.mjs` then adds or updates the app at the login. It always adds two things for you:

- tokens are addressed to your app only (`aud` is your client id), so another app can't reuse them;
- your app gets the `society4` scope: the person's on-chain identity and contact preference.

Rules the script checks before applying a file:

- public clients only, with PKCE (S256): app servers don't hold a login secret;
- no "implicit" or "password" grants;
- redirect addresses must be `https://`, an app scheme (`your.app://`), or `localhost` (dev clients only).

`dev/` holds clients that only exist on a developer's own computer. They are never applied
when `SOCIETY4_LOGIN_ENV=production`.
