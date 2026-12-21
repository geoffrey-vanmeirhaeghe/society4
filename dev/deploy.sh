#!/bin/sh
# SPDX-License-Identifier: EUPL-1.2
# Local chain only: deploy the contracts, register the backbone as an app, and write the
# addresses to /shared/chain.env for the backbone server. Safe to run again.
set -eu
RPC=${RPC:-http://chain:8545}
OUT=${OUT:-/shared}
# anvil's well-known test accounts: #0 is the core team (admin), #1 is the backbone server,
# #2 is the person who leads the backbone's app team. A server is never a member itself.
ADMIN_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
SERVER_KEY=0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d
SERVER=$(cast wallet address --private-key $SERVER_KEY)
LEAD_KEY=0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a
LEAD=$(cast wallet address --private-key $LEAD_KEY)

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

REQUEST_SERVER=$SERVER forge script script/Deploy.s.sol --rpc-url $RPC --broadcast --private-key $ADMIN_KEY \
  | tee /tmp/deploy.log | grep -E "S4_|Error" || true
grep -q "S4_IDENTITY=" /tmp/deploy.log || { cat /tmp/deploy.log; exit 1; }
grep -oE "S4_[A-Z_]+=0x[0-9a-fA-F]{40}" /tmp/deploy.log > /tmp/s4-chain.env
. /tmp/s4-chain.env

# The app team lead (a person, founding is open on a fresh chain) registers the backbone as an
# app with the server's key, and the core team approves it (no reviewer pool yet).
if [ "$(cast call $S4_IDENTITY 'idOf(address)(uint256)' $LEAD --rpc-url $RPC)" = "0" ]; then
  cast send $S4_IDENTITY 'addFounder(address)' $LEAD --private-key $ADMIN_KEY --rpc-url $RPC >/dev/null
fi
if [ "$(cast call $S4_CONTRIBUTION_LOG 'appCount()(uint256)' --rpc-url $RPC)" = "0" ]; then
  cast send $S4_CONTRIBUTION_LOG 'registerApp(address)' $SERVER --private-key $LEAD_KEY --rpc-url $RPC >/dev/null
fi
if [ "$(cast call $S4_CONTRIBUTION_LOG 'appStatus(uint256)(uint8)' 1 --rpc-url $RPC)" = "0" ]; then
  cast send $S4_CONTRIBUTION_LOG 'setAppStatus(uint256,uint8)' 1 1 --private-key $ADMIN_KEY --rpc-url $RPC >/dev/null
fi
# The open door: the backbone is an identity plugin, so everyone who signs up becomes a member and
# can recover by email. Switching a plugin on waits 7 days in public; on this local chain we skip ahead.
if [ "$(cast call $S4_IDENTITY 'isPlugin(address)(bool)' $SERVER --rpc-url $RPC)" = "false" ] && \
   [ "$(cast call $S4_IDENTITY 'pluginReadyAt(address)(uint64)' $SERVER --rpc-url $RPC)" = "0" ]; then
  cast send $S4_IDENTITY 'setPlugin(address,bool)' $SERVER true --private-key $ADMIN_KEY --rpc-url $RPC >/dev/null
  cast rpc evm_increaseTime 604800 --rpc-url $RPC >/dev/null
  cast rpc evm_mine --rpc-url $RPC >/dev/null
fi
echo "S4_APP_ID=1" >> /tmp/s4-chain.env
cp /tmp/s4-chain.env $OUT/chain.env
echo "Contracts ready:"; cat $OUT/chain.env
