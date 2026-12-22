// SPDX-License-Identifier: EUPL-1.2
// Takes screenshots of the template for docs/screens. Run `npm run build` first.
// Set CHROMIUM_PATH to use an already installed Chromium.
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";

const env = {
  ...process.env,
  SOCIETY4_ISSUER: "http://localhost:4200",
  SOCIETY4_CLIENT_ID: "template-web",
  APP_URL: "http://localhost:3200",
  SESSION_SECRET: "screenshots-only-secret-screenshots-1",
};
const procs = [
  spawn("node", ["../../packages/dev-login/server.js"], { env: { ...env, PORT: "4200", DEV_LOGIN_ISSUER: env.SOCIETY4_ISSUER }, stdio: "ignore" }),
  // Started directly, not through npx: stopping npx leaves the server running, and the next run would
  // then photograph pages from an old build, without their styles.
  spawn("node", ["node_modules/next/dist/bin/next", "start", "-p", "3200"], { env, stdio: "ignore" }),
];
const stop = () => procs.forEach((p) => p.kill());

async function waitFor(url) {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`${url} did not start`);
}

try {
  await waitFor(`${env.SOCIETY4_ISSUER}/jwks`);
  await waitFor(`${env.APP_URL}/nl`);
  const out = "docs/screens";
  mkdirSync(out, { recursive: true });
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 };

  const desktop = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  await desktop.goto(`${env.APP_URL}/nl`);
  await desktop.screenshot({ path: `${out}/01-public-nl-desktop.png` });

  const dark = await browser.newPage({ ...phone, colorScheme: "dark" });
  await dark.goto(`${env.APP_URL}/fr`);
  await dark.screenshot({ path: `${out}/02-public-fr-dark.png` });

  // Never save pages without their styles (an old server still running on this port).
  const styled = await desktop.evaluate(() => getComputedStyle(document.body).margin === "0px");
  if (!styled) throw new Error("The page has no styles. Stop the server that is still running on port 3200 and run `npm run build` again.");

  await desktop.goto(`${env.APP_URL}/nl/components`);
  await desktop.screenshot({ path: `${out}/09-components-nl.png`, fullPage: true });

  const page = await browser.newPage(phone);
  await page.goto(`${env.APP_URL}/nl/app`);
  await page.screenshot({ path: `${out}/03-dev-login.png` });
  await page.getByRole("button", { name: /Ann Peeters/ }).click();
  await page.waitForURL("**/nl/app");
  await page.screenshot({ path: `${out}/04-app-home-nl.png`, fullPage: true });
  await page.goto(`${env.APP_URL}/nl/app/circles/opvang-kerkstraat`);
  await page.screenshot({ path: `${out}/05-circle-nl.png`, fullPage: true });
  await page.getByRole("tab", { name: "Afspraken" }).click();
  await page.screenshot({ path: `${out}/06-agreement-nl.png`, fullPage: true });
  await page.goto(`${env.APP_URL}/nl/app/circles/opvang-kerkstraat/log`);
  await page.screenshot({ path: `${out}/07-log-help-nl.png`, fullPage: true });
  await page.goto(`${env.APP_URL}/de/app/check/e12`);
  await page.screenshot({ path: `${out}/08-check-de.png`, fullPage: true });
  await browser.close();
  console.log(`screenshots written to ${out}/`);
} finally {
  stop();
}
