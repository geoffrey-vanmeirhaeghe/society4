// SPDX-License-Identifier: EUPL-1.2
// Every page lives under a language: /nl, /fr, /de, /en. Addresses without one are sent to the
// language the person chose before (cookie), or the browser's language, or Dutch.
import { NextResponse, type NextRequest } from "next/server";
import { LOCALES, isLocale, negotiate } from "@society4/i18n";

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (LOCALES.some((l) => pathname === `/${l}` || pathname.startsWith(`/${l}/`))) return;
  const chosen = request.cookies.get("s4_lang")?.value;
  const locale = isLocale(chosen) ? chosen : negotiate(request.headers.get("accept-language"));
  const url = request.nextUrl.clone();
  url.pathname = `/${locale}${pathname === "/" ? "" : pathname}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!api|_next|favicon.ico|robots.txt|sitemap.xml|.*\\.).*)"],
};
