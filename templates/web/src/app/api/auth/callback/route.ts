import { NextResponse, type NextRequest } from "next/server";
import { finishLogin, settings } from "@/lib/session";

export async function GET(request: NextRequest) {
  const { appUrl } = settings();
  try {
    const returnTo = await finishLogin(request.nextUrl.searchParams);
    return NextResponse.redirect(new URL(returnTo, appUrl));
  } catch {
    return NextResponse.redirect(new URL("/", appUrl));
  }
}
