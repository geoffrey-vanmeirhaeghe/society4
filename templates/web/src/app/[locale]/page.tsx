// SPDX-License-Identifier: EUPL-1.2
// Public page: rendered ahead of time in each language, for search engines and first visits.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Users, HandHeart, Scale } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { LOCALES, getT, isLocale } from "@/lib/i18n";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  return {
    alternates: {
      canonical: `/${locale}`,
      languages: Object.fromEntries([...LOCALES.map((l) => [l, `/${l}`]), ["x-default", "/nl"]]),
    },
  };
}

export default async function Landing({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = getT(locale);
  const steps = [
    { icon: Users, title: t("landing.step1.title"), text: t("landing.step1.text") },
    { icon: HandHeart, title: t("landing.step2.title"), text: t("landing.step2.text") },
    { icon: Scale, title: t("landing.step3.title"), text: t("landing.step3.text") },
  ];
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-12 px-5 pb-16 pt-8">
      <section className="flex max-w-2xl flex-col gap-5">
        <h1 className="text-4xl font-extrabold tracking-tight text-balance">{t("landing.title")}</h1>
        <p className="text-xl text-muted-foreground">{t("landing.lead")}</p>
        <div>
          <Button asChild size="lg">
            <Link href={`/${locale}/app`}>{t("landing.cta")}</Link>
          </Button>
        </div>
      </section>
      <section aria-labelledby="how" className="flex flex-col gap-4">
        <h2 id="how" className="text-2xl font-semibold tracking-tight">
          {t("landing.how")}
        </h2>
        <ol className="grid gap-4 sm:grid-cols-3">
          {steps.map(({ icon: Icon, title, text }) => (
            <li key={title}>
              <Card className="h-full">
                <CardHeader>
                  <Icon aria-hidden="true" className="size-6" />
                  <CardTitle>
                    <h3>{title}</h3>
                  </CardTitle>
                  <CardDescription>{text}</CardDescription>
                </CardHeader>
              </Card>
            </li>
          ))}
        </ol>
      </section>
      <footer className="text-sm text-muted-foreground">{t("landing.open")}</footer>
    </div>
  );
}
