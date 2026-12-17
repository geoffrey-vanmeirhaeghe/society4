// SPDX-License-Identifier: EUPL-1.2
import { loadConfig } from "./config.ts";
import { discoverKeys } from "./auth.ts";
import { buildApp } from "./app.ts";
import { backboneKeys, receiveEvents } from "./events.ts";

const config = loadConfig();
const keys = await discoverKeys(config.issuer);
const app = buildApp({ ...config, keys, logger: true });
if (config.backboneUrl) {
  receiveEvents(app, await backboneKeys(config.backboneUrl), {
    async personDeleted(personId) {
      // TODO for your app: delete or anonymise everything you hold about this person.
      app.log.info({ personId }, "person deleted at Society4: forget them here");
    },
  });
}
await app.listen({ port: config.port, host: config.host });
