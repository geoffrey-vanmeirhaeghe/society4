import { NextResponse } from "next/server";
import { endSession, settings } from "@/lib/session";

export async function POST() {
  await endSession();
  return NextResponse.redirect(new URL("/", settings().appUrl), 303);
}
