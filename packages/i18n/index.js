// SPDX-License-Identifier: EUPL-1.2
// Shared Society4 texts in the four languages of the Belgian instance.
// Dutch is the default; English is always included as the fallback for visitors.
import nl from "./locales/nl.json" with { type: "json" };
import fr from "./locales/fr.json" with { type: "json" };
import de from "./locales/de.json" with { type: "json" };
import en from "./locales/en.json" with { type: "json" };

export const LOCALES = ["nl", "fr", "de", "en"];
export const DEFAULT_LOCALE = "nl";
export const messages = { nl, fr, de, en };

export function isLocale(value) {
  return LOCALES.includes(value);
}

/** Picks the best supported language from an Accept-Language header (or similar list). */
export function negotiate(acceptLanguage, fallback = DEFAULT_LOCALE) {
  if (!acceptLanguage) return fallback;
  const wanted = acceptLanguage
    .split(",")
    .map((part, i) => {
      const [tag, ...params] = part.trim().split(";");
      const q = params.find((p) => p.trim().startsWith("q="));
      return { lang: tag.trim().toLowerCase().split("-")[0], q: q ? Number(q.split("=")[1]) : 1, i };
    })
    .filter((w) => w.lang && w.q > 0)
    .sort((a, b) => b.q - a.q || a.i - b.i);
  return wanted.find((w) => isLocale(w.lang))?.lang ?? fallback;
}

/** Translates a key, filling in {placeholders}. Falls back to English, then to the key itself. */
export function t(locale, key, values = {}) {
  const text = messages[locale]?.[key] ?? messages.en[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (match, name) => (name in values ? String(values[name]) : match));
}
