// SPDX-License-Identifier: EUPL-1.2
import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const LOCALES = ["nl", "fr", "de", "en"] as const;
const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  const summary = violations.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).join(", ")})`);
  expect(summary, "WCAG 2.2 AA violations").toEqual([]);
}

async function logIn(page: Page, locale: string) {
  await page.goto(`/${locale}/app`);
  await page.getByRole("button", { name: /Ann Peeters/ }).click();
  await page.waitForURL(`**/${locale}/app`);
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(`${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    for (const locale of LOCALES) {
      test(`public page in ${locale} is accessible`, async ({ page }) => {
        await page.goto(`/${locale}`);
        await expect(page.locator("html")).toHaveAttribute("lang", locale);
        await expectAccessible(page);
      });

      test(`component overview in ${locale} is accessible`, async ({ page }) => {
        await page.goto(`/${locale}/components`);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await expectAccessible(page);
      });

      test(`app pages in ${locale} are accessible`, async ({ page }) => {
        await logIn(page, locale);
        await expectAccessible(page);

        await page.goto(`/${locale}/app/circles/opvang-kerkstraat`);
        for (const tab of await page.getByRole("tab").all()) {
          await tab.click();
          await expectAccessible(page);
        }
        await page.goto(`/${locale}/app/circles/opvang-kerkstraat/log`);
        await expectAccessible(page);
        await page.goto(`/${locale}/app/check/e12`);
        await expectAccessible(page);
      });
    }
  });
}

test("the first Tab press reaches the skip link", async ({ page }) => {
  await page.goto("/nl");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Ga naar de inhoud" })).toBeFocused();
});

test("keyboard focus is clearly visible on every kind of control", async ({ page }) => {
  await page.goto("/en/components");
  for (const control of [page.getByRole("button", { name: "secondary" }).first(), page.getByRole("tab").first(), page.getByRole("textbox").first()]) {
    await control.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(control).toBeFocused();
    await expect(control).toHaveCSS("outline-style", "solid");
    await expect(control).toHaveCSS("outline-width", "2px");
  }
});

test("addresses without a language follow the browser", async ({ browser }) => {
  const context = await browser.newContext({ locale: "fr-BE" });
  const page = await context.newPage();
  await page.goto("/");
  await expect(page).toHaveURL(/\/fr$/);
  await context.close();
});

test("the app needs Log in with Society4", async ({ page }) => {
  await page.goto("/en/app");
  await expect(page.getByRole("heading", { name: "Society4 dev login" })).toBeVisible();
});

test("logging out ends the session", async ({ page }) => {
  await logIn(page, "en");
  await page.getByRole("button", { name: "Log out" }).click();
  await page.goto("/en/app");
  await expect(page.getByRole("heading", { name: "Society4 dev login" })).toBeVisible();
});

test("a TEST VERSION banner shows while connected to the testnet", async ({ page }) => {
  await page.goto("/en");
  await expect(page.getByRole("note")).toHaveText(/TEST VERSION/);
});
