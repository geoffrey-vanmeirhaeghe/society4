// SPDX-License-Identifier: EUPL-1.2
import { Link, Redirect, router } from "expo-router";
import { Pressable, View } from "react-native";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Screen } from "@/components/screen";
import { PersonAvatar } from "@/components/person-avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { useData } from "@/lib/use-data";

export default function HomeGate() {
  const { session, ready } = useAuth();
  if (!ready) return null;
  if (!session) return <Redirect href="/login" />;
  return <Home />;
}

function Home() {
  const { t } = useI18n();
  const { session, logOut } = useAuth();
  const { me, circles, toCheck, invites } = useData();
  return (
    <Screen>
      <View className="flex-row items-center justify-between">
        <Text className="text-lg font-bold">Society4</Text>
        <LanguageSwitcher />
      </View>
      <View className="flex-row items-center justify-end gap-2">
        <Text variant="muted">{t("auth.loggedInAs", { name: session!.name ?? session!.sub })}</Text>
        <Button variant="link" size="sm" onPress={logOut}>
          <Text>{t("auth.logout")}</Text>
        </Button>
      </View>

      <View className="flex-row items-center justify-between">
        <View>
          <Text variant="muted">{t("app.hi", { name: me.name })}</Text>
          <Text variant="h3">{t("app.title")}</Text>
        </View>
        <PersonAvatar name={me.name} className="size-10" />
      </View>

      {toCheck.map((e) => {
        const [before, after] = t("app.logged", { helper: e.helper.name, when: e.when }).split("{what}");
        return (
          <Card key={e.id}>
            <CardHeader>
              <CardTitle>{t("app.toCheck")}</CardTitle>
            </CardHeader>
            <CardContent>
              <Text>
                {before}
                <Text className="font-bold">{e.what.toLowerCase()}</Text>
                {after}
              </Text>
            </CardContent>
            <CardFooter className="flex-wrap gap-3">
              <Button variant="outline" onPress={() => router.push(`/check/${e.id}`)}>
                <Text>{t("app.notRight")}</Text>
              </Button>
              <CardDescription>{t("app.countsIn", { days: e.daysLeft ?? 7 })}</CardDescription>
            </CardFooter>
          </Card>
        );
      })}

      {circles.map((c) => (
        <Link key={c.id} href={`/circles/${c.id}`} asChild>
          <Pressable
            accessibilityRole="link"
            role="link"
            accessibilityLabel={`${c.name}, ${t(`kind.${c.kind}`)}, ${t("app.people", { count: c.members.length })}`}
            className="rounded-xl active:opacity-80"
          >
            <Card className="flex-row items-center">
              <CardHeader className="flex-1 pr-0">
                <CardTitle>{c.name}</CardTitle>
                <CardDescription>
                  {t(`kind.${c.kind}`)} · {t("app.people", { count: c.members.length })}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex-row pl-0">
                {c.members.slice(0, 4).map((m) => (
                  <PersonAvatar key={m.id} name={m.name} className="-ml-2 border-2 border-background" />
                ))}
              </CardContent>
            </Card>
          </Pressable>
        </Link>
      ))}

      {invites.map((inv) => (
        <Card key={inv.circle}>
          <CardHeader>
            <CardTitle>{inv.circle}</CardTitle>
            <CardDescription>{t("app.inviteFrom", { name: inv.from })}</CardDescription>
          </CardHeader>
          <CardFooter className="gap-2">
            <Button variant="outline">
              <Text>{t("app.readAgreement")}</Text>
            </Button>
            <Button>
              <Text>{t("app.join")}</Text>
            </Button>
          </CardFooter>
        </Card>
      ))}
    </Screen>
  );
}
