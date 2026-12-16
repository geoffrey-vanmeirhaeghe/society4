// SPDX-License-Identifier: EUPL-1.2
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { load } from "../../data";

export default async function Check({ params }: { params: Promise<{ locale: string; entry: string }> }) {
  const { locale, t, toCheck } = await load(params);
  const { entry: id } = await params;
  const entry = toCheck.find((e) => e.id === id);
  if (!entry) notFound();

  return (
    <>
      <Link href={`/${locale}/app`} className="inline-flex min-h-11 items-center gap-1 self-start text-sm font-medium text-primary underline">
        <ChevronLeft aria-hidden="true" className="size-4" />
        {t("check.back")}
      </Link>
      <h1 className="text-2xl font-bold tracking-tight">{t("check.title")}</h1>
      <Card>
        <p>
          <strong>{entry.helper.name}</strong> {t("circle.helped")} <strong>{t("circle.youObject")}</strong>
        </p>
        <p className="text-sm text-muted-foreground">
          {entry.what} · {entry.when} · {t("hours", { count: entry.hours })}
        </p>
      </Card>
      <form className="flex flex-col gap-4">
        <Label>
          {t("check.tell", { name: entry.helper.name })}
          <Textarea name="reason" rows={4} placeholder={t("check.placeholder")} required />
        </Label>
        <p className="text-sm text-muted-foreground">{t("check.note")}</p>
        <Button size="lg">{t("check.submit")}</Button>
        <Button asChild variant="link">
          <Link href={`/${locale}/app`}>{t("check.fine")}</Link>
        </Button>
      </form>
    </>
  );
}
