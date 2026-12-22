// SPDX-License-Identifier: EUPL-1.2
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, Plus } from "lucide-react";
import { PersonAvatar } from "@/components/person-avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter } from "@/components/ui/card";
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
      <Button asChild variant="link" className="self-start">
        <Link href={`/${locale}/app`}>
          <ChevronLeft aria-hidden="true" />
          {t("circle.back")}
        </Link>
      </Button>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{circle.name}</h1>
        <p className="text-sm text-muted-foreground">
          {t(`kind.${circle.kind}`)} · {t("circle.families", { count: circle.members.length })}
        </p>
      </div>

      <Tabs defaultValue="help">
        <TabsList className="w-full">
          <TabsTrigger value="help">{t("circle.tab.help")}</TabsTrigger>
          <TabsTrigger value="agreement">{t("circle.tab.agreement")}</TabsTrigger>
          <TabsTrigger value="people">{t("circle.tab.people")}</TabsTrigger>
        </TabsList>

        <TabsContent value="help" className="flex flex-col gap-4">
          <Card className="py-0">
            <ul className="divide-y">
              {circle.entries.map((e) => (
                <li key={e.id} className="flex items-center justify-between gap-3 px-6 py-4">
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
          </Card>
          <Button asChild size="lg" className="self-end">
            <Link href={`/${locale}/app/circles/${circle.id}/log`}>
              <Plus aria-hidden="true" />
              {t("circle.logHelp")}
            </Link>
          </Button>
        </TabsContent>

        <TabsContent value="agreement">
          <Card>
            <CardContent>
              <ol className="list-decimal space-y-2 pl-5">
                {circle.agreement.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ol>
            </CardContent>
            <CardFooter className="flex-col items-start gap-2">
              <Button variant="outline">{t("circle.proposeChange")}</Button>
              <p className="text-sm text-muted-foreground">{t("circle.changeNote")}</p>
            </CardFooter>
          </Card>
        </TabsContent>

        <TabsContent value="people">
          <Card>
            <CardContent>
              <ul className="flex flex-col gap-3">
                {circle.members.map((m) => (
                  <li key={m.id} className="flex items-center gap-3">
                    <PersonAvatar name={m.name} />
                    {m.name}
                  </li>
                ))}
              </ul>
            </CardContent>
            <CardFooter>
              <Button variant="outline">{t("circle.invite")}</Button>
            </CardFooter>
          </Card>
        </TabsContent>
      </Tabs>
    </>
  );
}
