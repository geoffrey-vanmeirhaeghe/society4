// SPDX-License-Identifier: EUPL-1.2
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { PersonAvatar } from "@/components/person-avatar";
import { AvatarGroup } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { load } from "./data";

export default async function Home({ params }: { params: Promise<{ locale: string }> }) {
  const { locale, t, me, circles, toCheck, invites } = await load(params);
  return (
    <>
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm text-muted-foreground">{t("app.hi", { name: me.name })}</p>
          <h1 className="text-2xl font-semibold tracking-tight">{t("app.title")}</h1>
        </div>
        <PersonAvatar name={me.name} size="lg" />
      </div>

      {toCheck.map((e) => {
        const [before, after] = t("app.logged", { helper: e.helper.name, when: e.when }).split("{what}");
        return (
          <section key={e.id} aria-labelledby={`check-${e.id}`}>
            <Card>
              <CardHeader>
                <CardTitle>
                  <h2 id={`check-${e.id}`}>{t("app.toCheck")}</h2>
                </CardTitle>
              </CardHeader>
              <CardContent>
                {before}
                <strong>{e.what.toLowerCase()}</strong>
                {after}
              </CardContent>
              <CardFooter className="flex-wrap gap-3">
                <Button asChild variant="outline">
                  <Link href={`/${locale}/app/check/${e.id}`}>{t("app.notRight")}</Link>
                </Button>
                <span className="text-sm text-muted-foreground">{t("app.countsIn", { days: e.daysLeft ?? 7 })}</span>
              </CardFooter>
            </Card>
          </section>
        );
      })}

      <ul className="flex flex-col gap-3">
        {circles.map((c) => (
          <li key={c.id}>
            <Link href={`/${locale}/app/circles/${c.id}`} className="block rounded-xl">
              <Card className="hover:bg-accent">
                <CardHeader>
                  <CardTitle>
                    <h2>{c.name}</h2>
                  </CardTitle>
                  <CardDescription>
                    {t(`kind.${c.kind}`)} · {t("app.people", { count: c.members.length })}
                  </CardDescription>
                  <CardAction className="flex items-center gap-2 self-center">
                    <AvatarGroup>
                      {c.members.slice(0, 4).map((m) => (
                        <PersonAvatar key={m.id} name={m.name} />
                      ))}
                    </AvatarGroup>
                    <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
                  </CardAction>
                </CardHeader>
              </Card>
            </Link>
          </li>
        ))}
      </ul>

      {invites.map((inv) => (
        <Card key={inv.circle}>
          <CardHeader>
            <CardTitle>
              <h2>{inv.circle}</h2>
            </CardTitle>
            <CardDescription>{t("app.inviteFrom", { name: inv.from })}</CardDescription>
          </CardHeader>
          <CardFooter className="gap-2">
            <Button variant="outline">{t("app.readAgreement")}</Button>
            <Button>{t("app.join")}</Button>
          </CardFooter>
        </Card>
      ))}
    </>
  );
}
