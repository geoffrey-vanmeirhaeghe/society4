// SPDX-License-Identifier: EUPL-1.2
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, Plus } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { load } from "../../data";
import { StatusBadge } from "../../status-badge";

export default async function CirclePage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, t, me, circles } = await load(params);
  const { id } = await params;
  const circle = circles.find((c) => c.id === id);
  if (!circle) notFound();
  const name = (p: { id: string; name: string }, object = false) => (p.id === me.id ? t(object ? "circle.youObject" : "circle.you") : p.name);

  return (
    <>
      <Link href={`/${locale}/app`} className="inline-flex min-h-11 items-center gap-1 self-start text-sm font-medium text-primary underline">
        <ChevronLeft aria-hidden="true" className="size-4" />
        {t("circle.back")}
      </Link>
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{circle.name}</h1>
        <p className="text-sm text-muted-foreground">
          {t(`kind.${circle.kind}`)} · {t("circle.families", { count: circle.members.length })}
        </p>
      </div>

      <Tabs defaultValue="help">
        <TabsList>
          <TabsTrigger value="help">{t("circle.tab.help")}</TabsTrigger>
          <TabsTrigger value="agreement">{t("circle.tab.agreement")}</TabsTrigger>
          <TabsTrigger value="people">{t("circle.tab.people")}</TabsTrigger>
        </TabsList>

        <TabsContent value="help">
          <ul className="flex flex-col divide-y rounded-xl border bg-card">
            {circle.entries.map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-3 p-4">
                <div>
                  <p>
                    <strong>{name(e.helper)}</strong> {t("circle.helped")} <strong>{name(e.helped, true)}</strong>
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {e.what} · {e.when} · {t("hours", { count: e.hours })}
                  </p>
                </div>
                <StatusBadge status={e.status} t={t} />
              </li>
            ))}
          </ul>
          <Button asChild size="lg" className="self-end">
            <Link href={`/${locale}/app/circles/${circle.id}/log`}>
              <Plus aria-hidden="true" />
              {t("circle.logHelp")}
            </Link>
          </Button>
        </TabsContent>

        <TabsContent value="agreement">
          <Card>
            <ol className="list-decimal space-y-2 pl-5">
              {circle.agreement.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ol>
            <Button variant="outline">{t("circle.proposeChange")}</Button>
            <p className="text-sm text-muted-foreground">{t("circle.changeNote")}</p>
          </Card>
        </TabsContent>

        <TabsContent value="people">
          <Card>
            <ul className="flex flex-col gap-3">
              {circle.members.map((m) => (
                <li key={m.id} className="flex items-center gap-3">
                  <Avatar name={m.name} decorative className="size-8 text-xs" />
                  {m.name}
                </li>
              ))}
            </ul>
            <Button variant="outline">{t("circle.invite")}</Button>
          </Card>
        </TabsContent>
      </Tabs>
    </>
  );
}
