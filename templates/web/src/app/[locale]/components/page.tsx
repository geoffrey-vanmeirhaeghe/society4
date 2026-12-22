// SPDX-License-Identifier: EUPL-1.2
// Every component of this template with its variants, in light and dark next to each other, to judge
// a style choice at a glance. A working page for designers and developers: not linked from the app and
// kept out of search engines. Delete this folder if your app doesn't need it.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Check, ChevronRight, Plus } from "lucide-react";
import { Avatar, AvatarFallback, AvatarGroup, AvatarGroupCount } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { getT, isLocale, type T } from "@/lib/i18n";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: getT(locale)("overview.title"), robots: { index: false, follow: false } };
}

const BUTTONS = ["default", "secondary", "outline", "ghost", "link", "destructive"] as const;
const BADGES = ["default", "secondary", "outline", "ghost", "link", "destructive"] as const;
const COLOURS = [
  ["background", "bg-background"],
  ["foreground", "bg-foreground"],
  ["card", "bg-card"],
  ["popover", "bg-popover"],
  ["primary", "bg-primary"],
  ["secondary", "bg-secondary"],
  ["muted", "bg-muted"],
  ["muted-foreground", "bg-muted-foreground"],
  ["accent", "bg-accent"],
  ["destructive", "bg-destructive"],
  ["border", "bg-border"],
  ["input", "bg-input"],
  ["ring", "bg-ring"],
] as const;
const RADII = [
  ["sm", "rounded-sm"],
  ["md", "rounded-md"],
  ["lg", "rounded-lg"],
  ["xl", "rounded-xl"],
] as const;

export default async function Overview({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = getT(locale);
  return (
    <>
      <div className="mx-auto flex max-w-5xl flex-col gap-2 px-5 py-8">
        <h1 className="text-3xl font-semibold tracking-tight">{t("overview.title")}</h1>
        <p className="text-muted-foreground">{t("overview.lead")}</p>
      </div>
      <div className="grid lg:grid-cols-2">
        <Panel mode="light" t={t} />
        <Panel mode="dark" t={t} />
      </div>
    </>
  );
}

function Section({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-4">
      <h3 className="border-b pb-2 text-lg font-semibold">{name}</h3>
      {children}
    </section>
  );
}

function Panel({ mode, t }: { mode: "light" | "dark"; t: T }) {
  const id = (name: string) => `${mode}-${name}`;
  return (
    <section aria-labelledby={id("title")} className={`${mode} min-w-0 border-t bg-background px-5 py-8 text-foreground`}>
      <div className="mx-auto flex max-w-xl flex-col gap-10">
        <h2 id={id("title")} className="text-2xl font-semibold tracking-tight">
          {t(`overview.${mode}`)}
        </h2>

        <Section name={t("overview.colours")}>
          <ul className="grid grid-cols-3 gap-3 sm:grid-cols-4">
            {COLOURS.map(([name, swatch]) => (
              <li key={name} className="flex flex-col gap-1.5 text-xs">
                <span className={`h-12 rounded-md border ${swatch}`} />
                {name}
              </li>
            ))}
          </ul>
        </Section>

        <Section name={t("overview.corners")}>
          <ul className="flex flex-wrap gap-4">
            {RADII.map(([name, radius]) => (
              <li key={name} className="flex flex-col items-center gap-1.5 text-xs">
                <span className={`size-14 border bg-muted ${radius}`} />
                {name}
              </li>
            ))}
          </ul>
        </Section>

        <Section name={t("overview.text")}>
          <div className="flex flex-col gap-3">
            <p className="text-4xl font-extrabold tracking-tight">{t("landing.title")}</p>
            <p className="text-2xl font-semibold tracking-tight">{t("landing.how")}</p>
            <p>{t("landing.step1.text")}</p>
            <p className="text-sm text-muted-foreground">{t("landing.step3.text")}</p>
          </div>
        </Section>

        <Section name="Button">
          <div className="flex flex-wrap items-center gap-3">
            {BUTTONS.map((variant) => (
              <Button key={variant} variant={variant}>
                {variant}
              </Button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {(["xs", "sm", "default", "lg"] as const).map((size) => (
              <Button key={size} size={size}>
                {size}
              </Button>
            ))}
            <Button size="icon" aria-label={t("circle.logHelp")}>
              <Plus aria-hidden="true" />
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button>
              <Plus aria-hidden="true" />
              {t("circle.logHelp")}
            </Button>
            <Button variant="outline">
              {t("app.readAgreement")}
              <ChevronRight aria-hidden="true" />
            </Button>
            <Button disabled>{t("overview.disabled")}</Button>
          </div>
        </Section>

        <Section name="Badge">
          <div className="flex flex-wrap items-center gap-3">
            {BADGES.map((variant) => (
              <Badge key={variant} variant={variant}>
                {variant}
              </Badge>
            ))}
            <Badge variant="secondary">
              <Check aria-hidden="true" />
              {t("status.confirmed")}
            </Badge>
          </div>
        </Section>

        <Section name="Avatar">
          <div className="flex flex-wrap items-center gap-4" aria-hidden="true">
            {(["sm", "default", "lg"] as const).map((size) => (
              <Avatar key={size} size={size}>
                <AvatarFallback>A</AvatarFallback>
              </Avatar>
            ))}
            <AvatarGroup>
              {["A", "L", "T"].map((initial) => (
                <Avatar key={initial}>
                  <AvatarFallback>{initial}</AvatarFallback>
                </Avatar>
              ))}
              <AvatarGroupCount>+2</AvatarGroupCount>
            </AvatarGroup>
          </div>
        </Section>

        <Section name="Card">
          <Card>
            <CardHeader>
              <CardTitle>Dakherstellingen Gent</CardTitle>
              <CardDescription>{t("app.inviteFrom", { name: "Karel" })}</CardDescription>
              <CardAction>
                <Badge variant="outline">{t("status.waiting")}</Badge>
              </CardAction>
            </CardHeader>
            <CardContent>{t("landing.step1.text")}</CardContent>
            <CardFooter className="gap-2">
              <Button variant="outline">{t("app.readAgreement")}</Button>
              <Button>{t("app.join")}</Button>
            </CardFooter>
          </Card>
        </Section>

        <Section name="Tabs">
          {(["default", "line"] as const).map((variant) => (
            <Tabs key={variant} defaultValue="help">
              <TabsList variant={variant}>
                <TabsTrigger value="help">{t("circle.tab.help")}</TabsTrigger>
                <TabsTrigger value="agreement">{t("circle.tab.agreement")}</TabsTrigger>
                <TabsTrigger value="people">{t("circle.tab.people")}</TabsTrigger>
              </TabsList>
              <TabsContent value="help">{t("landing.step2.text")}</TabsContent>
              <TabsContent value="agreement">{t("landing.step1.text")}</TabsContent>
              <TabsContent value="people">{t("landing.step3.text")}</TabsContent>
            </Tabs>
          ))}
        </Section>

        <Section name="Label + Input">
          <div className="grid gap-2">
            <Label htmlFor={id("empty")}>{t("log.what")}</Label>
            <Input id={id("empty")} placeholder={t("circle.logHelp")} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor={id("invalid")}>{t("log.hours")}</Label>
            <Input id={id("invalid")} defaultValue="-4" aria-invalid="true" aria-describedby={id("error")} />
            <p id={id("error")} className="text-sm text-destructive">
              {t("overview.error")}
            </p>
          </div>
          <div className="grid gap-2">
            <Label htmlFor={id("disabled")}>{t("overview.disabled")}</Label>
            <Input id={id("disabled")} defaultValue="16/12/2026" disabled />
          </div>
        </Section>

        <Section name="Label + Textarea">
          <div className="grid gap-2">
            <Label htmlFor={id("textarea")}>{t("check.tell", { name: "Tom" })}</Label>
            <Textarea id={id("textarea")} placeholder={t("check.placeholder")} />
          </div>
        </Section>
      </div>
    </section>
  );
}
