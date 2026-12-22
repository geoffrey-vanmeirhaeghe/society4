// SPDX-License-Identifier: EUPL-1.2
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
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
      <Button asChild variant="link" className="self-start">
        <Link href={`/${locale}/app/circles/${circle.id}`}>
          <ChevronLeft aria-hidden="true" />
          {circle.name}
        </Link>
      </Button>
      <h1 className="text-2xl font-semibold tracking-tight">{t("log.title")}</h1>
      <form className="flex flex-col gap-4">
        <fieldset>
          <legend className="mb-2 text-sm leading-none font-medium">{t("log.who")}</legend>
          <div className="flex flex-wrap gap-2">
            {others.map((m, i) => (
              <label key={m.id} className="cursor-pointer">
                <input type="radio" name="helped" value={m.id} defaultChecked={i === 0} className="peer sr-only" />
                <span className={buttonVariants({
                    variant: "outline",
                    className:
                      "peer-checked:border-primary peer-checked:bg-primary peer-checked:text-primary-foreground peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring dark:peer-checked:border-primary dark:peer-checked:bg-primary",
                  })}>
                  {m.name}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-2">
          <Label htmlFor="what">{t("log.what")}</Label>
          <Input id="what" name="what" defaultValue="Namiddagopvang, 3 kinderen" />
        </div>
        <div className="flex gap-3">
          <div className="grid flex-1 gap-2">
            <Label htmlFor="when">{t("log.when")}</Label>
            <Input id="when" name="when" type="date" defaultValue="2026-12-16" />
          </div>
          <div className="grid flex-1 gap-2">
            <Label htmlFor="hours">{t("log.hours")}</Label>
            <Input id="hours" name="hours" type="number" inputMode="decimal" min={0.5} step={0.5} defaultValue={4} />
          </div>
        </div>
        <p className="text-sm text-muted-foreground">{t("log.note", { name: others[0].name })}</p>
        <Button size="lg">{t("log.submit")}</Button>
      </form>
    </>
  );
}
