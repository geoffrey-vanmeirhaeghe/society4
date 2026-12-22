// SPDX-License-Identifier: EUPL-1.2
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
      <Button asChild variant="link" className="self-start">
        <Link href={`/${locale}/app`}>
          <ChevronLeft aria-hidden="true" />
          {t("check.back")}
        </Link>
      </Button>
      <h1 className="text-2xl font-semibold tracking-tight">{t("check.title")}</h1>
      <Card>
        <CardContent>
          <p>
            <strong>{entry.helper.name}</strong> {t("circle.helped")} <strong>{t("circle.youObject")}</strong>
          </p>
          <p className="text-sm text-muted-foreground">
            {entry.what} · {entry.when} · {t("hours", { count: entry.hours })}
          </p>
        </CardContent>
      </Card>
      <form className="flex flex-col gap-4">
        <div className="grid gap-2">
          <Label htmlFor="reason">{t("check.tell", { name: entry.helper.name })}</Label>
          <Textarea id="reason" name="reason" rows={4} placeholder={t("check.placeholder")} required />
        </div>
        <p className="text-sm text-muted-foreground">{t("check.note")}</p>
        <Button size="lg">{t("check.submit")}</Button>
        <Button asChild variant="link">
          <Link href={`/${locale}/app`}>{t("check.fine")}</Link>
        </Button>
      </form>
    </>
  );
}
