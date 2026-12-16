// SPDX-License-Identifier: EUPL-1.2
import { loadConfig } from "./config.ts";
import { discoverKeys } from "./auth.ts";
import { buildApp } from "./app.ts";

const config = loadConfig();
const keys = await discoverKeys(config.issuer);
const app = buildApp({ ...config, keys, logger: true });
await app.listen({ port: config.port, host: config.host });
