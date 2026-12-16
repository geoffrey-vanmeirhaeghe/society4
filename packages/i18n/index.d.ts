// SPDX-License-Identifier: EUPL-1.2
import type nl from "./locales/nl.json";

export type Locale = "nl" | "fr" | "de" | "en";
export type MessageKey = keyof typeof nl;
export declare const LOCALES: readonly Locale[];
export declare const DEFAULT_LOCALE: Locale;
export declare const messages: Record<Locale, Record<MessageKey, string>>;
export declare function isLocale(value: unknown): value is Locale;
export declare function negotiate(acceptLanguage: string | null | undefined, fallback?: Locale): Locale;
export declare function t(locale: Locale, key: MessageKey, values?: Record<string, string | number>): string;
