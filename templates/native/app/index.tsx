// SPDX-License-Identifier: EUPL-1.2
import { Link, Redirect, router } from "expo-router";
import { Pressable, View } from "react-native";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Screen } from "@/components/screen";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Heading, Muted, Text } from "@/components/ui/text";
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
        <Muted>{t("auth.loggedInAs", { name: session!.name ?? session!.sub })}</Muted>
        <Button variant="link" size="sm" onPress={logOut}>
          <Text>{t("auth.logout")}</Text>
        </Button>
      </View>

      <View className="flex-row items-center justify-between">
        <View>
          <Muted>{t("app.hi", { name: me.name })}</Muted>
          <Heading>{t("app.title")}</Heading>
        </View>
        <Avatar name={me.name} />
      </View>

      {toCheck.map((e) => {
        const [before, after] = t("app.logged", { helper: e.helper.name, when: e.when }).split("{what}");
        return (
          <Card key={e.id} className="border-warning bg-accent">
            <Text role="heading" accessibilityRole="header" className="text-sm font-semibold text-accent-foreground">
              {t("app.toCheck")}
            </Text>
            <Text className="text-accent-foreground">
              {before}
              <Text className="font-bold text-accent-foreground">{e.what.toLowerCase()}</Text>
              {after}
            </Text>
            <View className="flex-row flex-wrap items-center gap-3">
              <Button variant="outline" onPress={() => router.push(`/check/${e.id}`)}>
                <Text>{t("app.notRight")}</Text>
              </Button>
              <Text className="text-sm text-accent-foreground">{t("app.countsIn", { days: e.daysLeft ?? 7 })}</Text>
            </View>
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
            <Card className="flex-row items-center justify-between">
              <View className="flex-1 gap-1">
                <Text className="font-semibold">{c.name}</Text>
                <Muted>
                  {t(`kind.${c.kind}`)} · {t("app.people", { count: c.members.length })}
                </Muted>
              </View>
              <View className="flex-row">
                {c.members.slice(0, 4).map((m) => (
                  <Avatar key={m.id} name={m.name} className="-ml-2 size-8 border-2 border-card" />
                ))}
              </View>
            </Card>
          </Pressable>
        </Link>
      ))}

      {invites.map((inv) => (
        <Card key={inv.circle}>
          <View>
            <Muted>{t("app.inviteFrom", { name: inv.from })}</Muted>
            <Text className="font-semibold">{inv.circle}</Text>
          </View>
          <View className="flex-row gap-2">
            <Button variant="outline">
              <Text>{t("app.readAgreement")}</Text>
            </Button>
            <Button>
              <Text>{t("app.join")}</Text>
            </Button>
          </View>
        </Card>
      ))}
    </Screen>
  );
}
