// SPDX-License-Identifier: EUPL-1.2
// Everything under /<lang>/app needs "Log in with Society4".
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { getSession } from "@/lib/session";
import { getT, isLocale } from "@/lib/i18n";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function AppLayout({ children, params }: { children: React.ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const session = await getSession();
  if (!session) redirect(`/api/auth/login?returnTo=${encodeURIComponent(`/${locale}/app`)}`);
  const t = getT(isLocale(locale) ? locale : "nl");
  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-4 px-5 pb-24 pt-2">
      <form action="/api/auth/logout" method="post" className="flex items-center justify-end gap-2 text-sm text-muted-foreground">
        <span>{t("auth.loggedInAs", { name: session.name ?? session.sub })}</span>
        <Button variant="link" size="sm">
          {t("auth.logout")}
        </Button>
      </form>
      {children}
    </div>
  );
}
