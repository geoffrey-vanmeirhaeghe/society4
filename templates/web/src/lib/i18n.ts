// SPDX-License-Identifier: EUPL-1.2
// Texts: shared Society4 texts (@society4/i18n) plus this app's own (src/messages/*.json).
import "server-only";
import { LOCALES, DEFAULT_LOCALE, messages as shared, isLocale, type Locale } from "@society4/i18n";
import nl from "@/messages/nl.json";
import fr from "@/messages/fr.json";
import de from "@/messages/de.json";
import en from "@/messages/en.json";

export { LOCALES, DEFAULT_LOCALE, isLocale, type Locale };

const own = { nl, fr, de, en } satisfies Record<Locale, Record<keyof typeof nl, string>>;
export type Key = keyof typeof nl | keyof (typeof shared)["nl"];
export type T = (key: Key, values?: Record<string, string | number>) => string;

export function getT(locale: Locale): T {
  const dict: Record<string, string> = { ...shared[locale], ...own[locale] };
  return (key, values = {}) =>
    (dict[key] ?? key).replace(/\{(\w+)\}/g, (m, name: string) => (name in values ? String(values[name]) : m));
}

/** Language names, each in its own language, for the language switcher. */
export const languageNames = Object.fromEntries(LOCALES.map((l) => [l, shared[l]["language.name"]])) as Record<Locale, string>;
