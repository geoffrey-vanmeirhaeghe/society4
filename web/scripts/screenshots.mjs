// Takes a phone-sized screenshot of each screen. Needs Chrome installed.
// Usage: npm run screenshots -- [output folder]   (default: ../docs/screens)
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const out = resolve(process.argv[2] ?? "../docs/screens");
const screens = ["welcome", "vouches", "home", "circle", "log", "object"];
mkdirSync(out, { recursive: true });

const server = await createServer({ server: { host: "127.0.0.1", port: 0 }, logLevel: "error" });
await server.listen();
const base = server.resolvedUrls.local[0];

try {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome" });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  for (const [i, s] of screens.entries()) {
    await page.goto(`${base}?screen=${s}`);
    await page.waitForSelector("main");
    await page.screenshot({ path: `${out}/${i + 1}-${s}.png` });
    console.log(`${out}/${i + 1}-${s}.png`);
  }
  await browser.close();
} finally {
  await server.close();
}
