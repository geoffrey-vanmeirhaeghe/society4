# @society4/dev-login

A stand-in for "Log in with Society4", for local development and tests only. It speaks the same
OpenID Connect (authorization code + PKCE) as the real login will, but anyone can pick a test
person (Ann, Bart, Chloé, Dieter, Emma). It refuses to start when `NODE_ENV=production`.

```sh
node server.js            # http://localhost:4000
curl "localhost:4000/dev/token?person=dev-ann&audience=my-app"   # quick token for scripts
```
