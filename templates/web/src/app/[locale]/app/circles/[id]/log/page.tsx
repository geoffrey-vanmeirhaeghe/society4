// SPDX-License-Identifier: EUPL-1.2
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { load } from "../../../data";

export default async function LogHelp({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, t, me, circles } = await load(params);
  const { id } = await params;
  const circle = circles.find((c) => c.id === id);
  if (!circle) notFound();
  const others = circle.members.filter((m) => m.id !== me.id);

  return (
    <>
      <Link href={`/${locale}/app/circles/${circle.id}`} className="inline-flex min-h-11 items-center gap-1 self-start text-sm font-medium text-primary underline">
        <ChevronLeft aria-hidden="true" className="size-4" />
        {circle.name}
      </Link>
      <h1 className="text-2xl font-bold tracking-tight">{t("log.title")}</h1>
      <form className="flex flex-col gap-4">
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-sm font-medium">{t("log.who")}</legend>
          <div className="flex flex-wrap gap-2">
            {others.map((m, i) => (
              <label key={m.id} className="cursor-pointer">
                <input type="radio" name="helped" value={m.id} defaultChecked={i === 0} className="peer sr-only" />
                <span className="inline-flex min-h-11 items-center rounded-full border border-input bg-card px-4 peer-checked:border-primary peer-checked:bg-primary peer-checked:text-primary-foreground peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring">
                  {m.name}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <Label>
          {t("log.what")}
          <Input name="what" defaultValue="Namiddagopvang, 3 kinderen" />
        </Label>
        <div className="flex gap-3">
          <Label className="flex-1">
            {t("log.when")}
            <Input name="when" type="date" defaultValue="2026-12-16" />
          </Label>
          <Label className="flex-1">
            {t("log.hours")}
            <Input name="hours" type="number" inputMode="decimal" min={0.5} step={0.5} defaultValue={4} />
          </Label>
        </div>
        <p className="text-sm text-muted-foreground">{t("log.note", { name: others[0].name })}</p>
        <Button size="lg">{t("log.submit")}</Button>
      </form>
    </>
  );
}
