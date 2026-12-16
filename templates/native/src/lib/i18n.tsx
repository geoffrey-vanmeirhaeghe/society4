// SPDX-License-Identifier: EUPL-1.2
// Texts: shared Society4 texts (@society4/i18n) plus this app's own (src/messages/*.json).
// The language starts from the phone's settings (Dutch if none of the four), and can be changed in the app.
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { getLocales } from "expo-localization";
import { LOCALES, messages as shared, negotiate, type Locale } from "@society4/i18n";
import nl from "@/messages/nl.json";
import fr from "@/messages/fr.json";
import de from "@/messages/de.json";
import en from "@/messages/en.json";

const own = { nl, fr, de, en } satisfies Record<Locale, Record<keyof typeof nl, string>>;
export type Key = keyof typeof nl | keyof (typeof shared)["nl"];
export type T = (key: Key, values?: Record<string, string | number>) => string;

export function makeT(locale: Locale): T {
  const dict: Record<string, string> = { ...shared[locale], ...own[locale] };
  return (key, values = {}) =>
    (dict[key] ?? key).replace(/\{(\w+)\}/g, (m, name: string) => (name in values ? String(values[name]) : m));
}

export function deviceLocale(): Locale {
  return negotiate(getLocales().map((l) => l.languageCode).filter(Boolean).join(","));
}

export const languageNames = Object.fromEntries(LOCALES.map((l) => [l, shared[l]["language.name"]])) as Record<Locale, string>;

const I18nContext = createContext<{ locale: Locale; t: T; setLocale: (l: Locale) => void } | null>(null);

export function I18nProvider({ children, initial }: { children: ReactNode; initial?: Locale }) {
  const [locale, setLocale] = useState<Locale>(initial ?? deviceLocale);
  const value = useMemo(() => ({ locale, t: makeT(locale), setLocale }), [locale]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("useI18n needs <I18nProvider>");
  return ctx;
}

export { LOCALES, type Locale };
