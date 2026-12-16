// SPDX-License-Identifier: EUPL-1.2
// Accessibility checks: builds nothing itself; run `npm run build` first. Starts the stand-in
// Society4 login and the built app, then checks every page with axe (WCAG 2.2 AA).
import { defineConfig } from "@playwright/test";

const env = {
  SOCIETY4_ISSUER: "http://localhost:4100",
  SOCIETY4_CLIENT_ID: "template-web",
  APP_URL: "http://localhost:3100",
  SESSION_SECRET: "test-only-secret-test-only-secret-1234",
};

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  reporter: [["list"]],
  use: {
    baseURL: env.APP_URL,
    launchOptions: process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
  },
  webServer: [
    {
      command: "node ../../packages/dev-login/server.js",
      url: `${env.SOCIETY4_ISSUER}/.well-known/openid-configuration`,
      env: { PORT: "4100", DEV_LOGIN_ISSUER: env.SOCIETY4_ISSUER },
      reuseExistingServer: false,
    },
    {
      command: "npx next start -p 3100",
      url: `${env.APP_URL}/nl`,
      env,
      reuseExistingServer: false,
    },
  ],
});
