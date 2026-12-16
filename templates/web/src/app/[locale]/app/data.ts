import "server-only";
import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { getT, isLocale } from "@/lib/i18n";
import { mockData } from "@/lib/mock";

/** Shared setup for the app pages: language, texts, the logged-in person and their data. */
export async function load(params: Promise<{ locale: string }>) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  // Pages render alongside the layout, so they check the login too.
  const session = await getSession();
  if (!session) redirect(`/api/auth/login?returnTo=${encodeURIComponent(`/${locale}/app`)}`);
  const me = { id: session.sub, name: session.name?.split(" ")[0] ?? session.sub };
  return { locale, t: getT(locale), me, ...mockData(me) };
}
