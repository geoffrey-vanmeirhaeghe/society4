#!/usr/bin/env bash
# Creates an app from a template with the starter, using the shared packages as local tarballs
# (as if they were published), installs it and runs its checks. Usage: test/smoke.sh server|web|native
set -euo pipefail
template=$1
here=$(cd "$(dirname "$0")/.." && pwd)
repo=$(cd "$here/../.." && pwd)
work=$(mktemp -d)
for p in theme i18n dev-login; do (cd "$repo/packages/$p" && npm pack --silent --pack-destination "$work" >/dev/null); done
node "$here/index.js" "$work/my-app" --template "$template" --from "$repo" >/dev/null
cd "$work/my-app"
node -e '
const fs = require("fs"); const pj = JSON.parse(fs.readFileSync("package.json"));
const tgz = fs.readdirSync("..").filter((f) => f.endsWith(".tgz"));
for (const field of ["dependencies", "devDependencies"]) for (const dep of Object.keys(pj[field] ?? {})) {
  if (!dep.startsWith("@society4/")) continue;
  const file = tgz.find((f) => f.startsWith(dep.slice(1).replace("/", "-") + "-"));
  pj[field][dep] = "file:../" + file;
}
fs.writeFileSync("package.json", JSON.stringify(pj, null, 2));'
npm install --no-audit --no-fund --install-links >/dev/null
case $template in
  server) npm run typecheck && npm test ;;
  web) cp .env.example .env.local && NEXT_TELEMETRY_DISABLED=1 npm run build ;;
  native) npm run typecheck && npm test && npm run lint ;;
esac
echo "smoke test passed: $template"
