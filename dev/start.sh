#!/bin/sh
# SPDX-License-Identifier: EUPL-1.2
# Starts the whole Society4 backbone on this computer, then the example web app.
# Needs Docker Desktop (running) and Node 22. First start takes a few minutes.
set -eu
cd "$(dirname "$0")"

# The contracts need their libraries (git submodules). Fetch them if missing or outdated.
if command -v git >/dev/null 2>&1 && [ -d ../.git ]; then
  git -C .. submodule update --init --recursive
fi
if [ ! -f ../contracts/lib/forge-std/src/Script.sol ] || [ ! -d ../contracts/lib/openzeppelin-contracts/contracts ]; then
  echo "The contract libraries are missing. Run: git submodule update --init --recursive" >&2
  exit 1
fi

echo "1/3 Starting the local chain, the login and the backbone (Docker)..."
if ! docker compose up -d --build --wait chain login backbone; then
  echo "" >&2
  echo "Something did not start. Logs of the contract deploy step:" >&2
  docker compose logs --no-log-prefix deploy >&2 || true
  exit 1
fi

echo "2/3 Preparing the example web app..."
cd ../templates/web
if [ ! -f .env.local ]; then
  cat > .env.local <<ENV
SOCIETY4_ISSUER=http://localhost:8080/realms/society4
SOCIETY4_CLIENT_ID=my-app
APP_URL=http://localhost:3000
SESSION_SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('base64'))")
SOCIETY4_NETWORK=local
ENV
fi
[ -d node_modules ] || npm ci

cat <<MSG

Everything is running:
  Example app     http://localhost:3000   (log in, then make a passkey)
  Login           http://localhost:8080/realms/society4/account
  Login admin     http://localhost:8080/admin   (admin / admin)
  Backbone        http://localhost:4100/health
  Local chain     http://localhost:8545

3/3 Starting the example web app (Ctrl+C stops it; the rest keeps running).
Stop everything later with: dev/stop.sh
MSG
exec npm run dev
