#!/usr/bin/env node
// SPDX-License-Identifier: EUPL-1.2
import { createDevLogin } from "./login.js";

const port = Number(process.env.PORT ?? 4000);
const issuer = process.env.DEV_LOGIN_ISSUER ?? `http://localhost:${port}`;
const { server } = await createDevLogin({ issuer });
server.listen(port, process.env.HOST ?? "0.0.0.0", () => console.log(`Society4 dev login on ${issuer} (development only)`));
