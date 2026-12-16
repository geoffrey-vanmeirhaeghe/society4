// SPDX-License-Identifier: EUPL-1.2
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { BackLink } from "@/components/back-link";
import { Screen } from "@/components/screen";
import { StatusBadge } from "@/components/status-badge";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Heading, Muted, Text } from "@/components/ui/text";
import { useI18n } from "@/lib/i18n";
import { useData } from "@/lib/use-data";

export default function CircleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useI18n();
  const { me, circles } = useData();
  const [tab, setTab] = useState("help");
  const circle = circles.find((c) => c.id === id);
  if (!circle) return null;
  const name = (p: { id: string; name: string }, object = false) => (p.id === me.id ? t(object ? "circle.youObject" : "circle.you") : p.name);

  return (
    <Screen>
      <BackLink label={t("circle.back")} href="/" />
      <View>
        <Heading>{circle.name}</Heading>
        <Muted>
          {t(`kind.${circle.kind}`)} · {t("circle.families", { count: circle.members.length })}
        </Muted>
      </View>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="help"><Text>{t("circle.tab.help")}</Text></TabsTrigger>
          <TabsTrigger value="agreement"><Text>{t("circle.tab.agreement")}</Text></TabsTrigger>
          <TabsTrigger value="people"><Text>{t("circle.tab.people")}</Text></TabsTrigger>
        </TabsList>

        <TabsContent value="help">
          <Card className="gap-0 p-0">
            {circle.entries.map((e, i) => (
              <View key={e.id} accessible className={`flex-row items-center justify-between gap-3 p-4 ${i ? "border-t border-border" : ""}`}>
                <View className="flex-1">
                  <Text>
                    <Text className="font-bold">{name(e.helper)}</Text> {t("circle.helped")} <Text className="font-bold">{name(e.helped, true)}</Text>
                  </Text>
                  <Muted>
                    {e.what} · {e.when} · {t("hours", { count: e.hours })}
                  </Muted>
                </View>
                <StatusBadge status={e.status} t={t} />
              </View>
            ))}
          </Card>
          <Button size="lg" className="self-end" onPress={() => router.push(`/circles/${circle.id}/log`)}>
            <Text>+ {t("circle.logHelp")}</Text>
          </Button>
        </TabsContent>

        <TabsContent value="agreement">
          <Card>
            {circle.agreement.map((a, i) => (
              <Text key={a}>
                {i + 1}. {a}
              </Text>
            ))}
            <Button variant="outline">
              <Text>{t("circle.proposeChange")}</Text>
            </Button>
            <Muted>{t("circle.changeNote")}</Muted>
          </Card>
        </TabsContent>

        <TabsContent value="people">
          <Card>
            {circle.members.map((m) => (
              <View key={m.id} className="flex-row items-center gap-3">
                <Avatar name={m.name} className="size-8" />
                <Text>{m.name}</Text>
              </View>
            ))}
            <Button variant="outline">
              <Text>{t("circle.invite")}</Text>
            </Button>
          </Card>
        </TabsContent>
      </Tabs>
    </Screen>
  );
}
