import { NextResponse, type NextRequest } from "next/server";
import { isLocale } from "@society4/i18n";
import { startLogin } from "@/lib/session";

export async function GET(request: NextRequest) {
  const returnTo = request.nextUrl.searchParams.get("returnTo") ?? "/";
  const lang = returnTo.split("/")[1];
  return NextResponse.redirect(await startLogin(returnTo, isLocale(lang) ? lang : "nl"));
}
