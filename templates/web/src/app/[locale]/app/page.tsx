// SPDX-License-Identifier: EUPL-1.2
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { load } from "./data";

export default async function Home({ params }: { params: Promise<{ locale: string }> }) {
  const { locale, t, me, circles, toCheck, invites } = await load(params);
  return (
    <>
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm text-muted-foreground">{t("app.hi", { name: me.name })}</p>
          <h1 className="text-2xl font-bold tracking-tight">{t("app.title")}</h1>
        </div>
        <Avatar name={me.name} decorative />
      </div>

      {toCheck.map((e) => {
        const [before, after] = t("app.logged", { helper: e.helper.name, when: e.when }).split("{what}");
        return (
          <section key={e.id} aria-labelledby={`check-${e.id}`}>
            <Card className="border-warning bg-accent text-accent-foreground">
              <h2 id={`check-${e.id}`} className="text-sm font-semibold">
                {t("app.toCheck")}
              </h2>
              <p>
                {before}
                <strong>{e.what.toLowerCase()}</strong>
                {after}
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <Button asChild variant="outline">
                  <Link href={`/${locale}/app/check/${e.id}`}>{t("app.notRight")}</Link>
                </Button>
                <span className="text-sm">{t("app.countsIn", { days: e.daysLeft ?? 7 })}</span>
              </div>
            </Card>
          </section>
        );
      })}

      <ul className="flex flex-col gap-3">
        {circles.map((c) => (
          <li key={c.id}>
            <Link href={`/${locale}/app/circles/${c.id}`} className="block rounded-xl">
              <Card className="flex-row items-center justify-between hover:bg-muted">
                <div className="flex flex-col gap-1">
                  <CardTitle>{c.name}</CardTitle>
                  <CardDescription>
                    {t(`kind.${c.kind}`)} · {t("app.people", { count: c.members.length })}
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <span className="flex -space-x-2">
                    {c.members.slice(0, 4).map((m) => (
                      <Avatar key={m.id} name={m.name} decorative className="size-8 border-2 border-card text-xs" />
                    ))}
                  </span>
                  <ChevronRight aria-hidden="true" className="size-5 text-muted-foreground" />
                </div>
              </Card>
            </Link>
          </li>
        ))}
      </ul>

      {invites.map((inv) => (
        <Card key={inv.circle}>
          <div>
            <p className="text-sm text-muted-foreground">{t("app.inviteFrom", { name: inv.from })}</p>
            <h2 className="font-semibold">{inv.circle}</h2>
          </div>
          <div className="flex gap-2">
            <Button variant="outline">{t("app.readAgreement")}</Button>
            <Button>{t("app.join")}</Button>
          </div>
        </Card>
      ))}
    </>
  );
}
