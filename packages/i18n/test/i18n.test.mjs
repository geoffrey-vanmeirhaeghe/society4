// SPDX-License-Identifier: EUPL-1.2
import { test } from "node:test";
import assert from "node:assert/strict";
import { LOCALES, DEFAULT_LOCALE, messages, negotiate, t } from "../index.js";

test("all four languages are present and Dutch is the default", () => {
  assert.deepEqual(LOCALES, ["nl", "fr", "de", "en"]);
  assert.equal(DEFAULT_LOCALE, "nl");
});

for (const locale of LOCALES) {
  test(`${locale} has exactly the same keys as Dutch, none empty`, () => {
    assert.deepEqual(Object.keys(messages[locale]).sort(), Object.keys(messages.nl).sort());
    for (const [key, text] of Object.entries(messages[locale])) assert.ok(text.trim(), `${locale}.${key} is empty`);
  });
  test(`${locale} keeps the same {placeholders} as Dutch`, () => {
    const holes = (s) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    for (const key of Object.keys(messages.nl)) assert.equal(holes(messages[locale][key]), holes(messages.nl[key]), key);
  });
}

test("negotiate picks the best supported language", () => {
  assert.equal(negotiate(undefined), "nl");
  assert.equal(negotiate("fr-BE,fr;q=0.9,en;q=0.8"), "fr");
  assert.equal(negotiate("es-ES,de;q=0.5,en;q=0.7"), "en");
  assert.equal(negotiate("ja"), "nl");
  assert.equal(negotiate("en;q=0,de"), "de");
});

test("t fills placeholders and falls back to the key", () => {
  assert.equal(t("de", "auth.loggedInAs", { name: "Ann" }), "Angemeldet als Ann");
  assert.equal(t("nl", "nope.missing"), "nope.missing");
});
