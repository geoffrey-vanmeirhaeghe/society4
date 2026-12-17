#!/bin/sh
# SPDX-License-Identifier: EUPL-1.2
# Stops the local backbone. Add --wipe to also delete everything (accounts, chain, data) and start fresh.
cd "$(dirname "$0")"
if [ "${1:-}" = "--wipe" ]; then docker compose down -v; else docker compose down; fi
