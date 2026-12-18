#!/bin/sh
# SPDX-License-Identifier: EUPL-1.2
# Local chain only: deploy the Society4 log and write its address to /shared/chain.env for the
# backbone server. Safe to run again.
set -eu
RPC=${RPC:-http://chain:8545}
OUT=${OUT:-/shared}
# anvil's well-known test accounts: #0 is the core team (admin), #1 is the backbone server (the writer).
ADMIN_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
SERVER_KEY=0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d
SERVER=$(cast wallet address --private-key $SERVER_KEY)

git config --global --add safe.directory '*' 2>/dev/null || true

# Compile first. The first time, forge downloads the Solidity compiler; on a shaky
# connection that download can break off, so try a few times. The compiler is kept
# in a Docker volume, so later starts need no download.
tries=0
until forge build; do
  tries=$((tries + 1))
  if [ $tries -ge 5 ]; then
    echo "Could not compile the contracts (the compiler download kept failing). Check your internet connection and run dev/start.sh again." >&2
    exit 1
  fi
  echo "Compile failed, trying again in $((tries * 5)) seconds ($tries/5)..." >&2
  sleep $((tries * 5))
done

WRITER=$SERVER forge script script/Deploy.s.sol --rpc-url $RPC --broadcast --private-key $ADMIN_KEY \
  | tee /tmp/deploy.log | grep -E "S4_|Error" || true
grep -q "S4_LOG=" /tmp/deploy.log || { cat /tmp/deploy.log; exit 1; }
grep -oE "S4_[A-Z_]+=0x[0-9a-fA-F]{40}" /tmp/deploy.log > /tmp/s4-chain.env
cp /tmp/s4-chain.env $OUT/chain.env
echo "Contracts ready:"; cat $OUT/chain.env
