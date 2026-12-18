// SPDX-License-Identifier: EUPL-1.2
import { defineConfig } from "vitest/config";

// Most tests start a fresh in-memory Postgres (PGlite) and run every migration, which takes 2-3 s
// on its own. On a busy CI runner, with the local-chain suites running alongside, that came close
// to the 5 s default and sometimes went over it, so give each test more room.
export default defineConfig({
  test: { testTimeout: 20_000 },
});
