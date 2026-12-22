// SPDX-License-Identifier: EUPL-1.2
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { BackLink } from "@/components/back-link";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { useI18n } from "@/lib/i18n";
import { useData } from "@/lib/use-data";

export default function LogHelp() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useI18n();
  const { me, circles } = useData();
  const circle = circles.find((c) => c.id === id);
  const others = circle?.members.filter((m) => m.id !== me.id) ?? [];
  const [helped, setHelped] = useState(others[0]?.id);
  if (!circle) return null;

  return (
    <Screen>
      <BackLink label={circle.name} href={`/circles/${circle.id}`} />
      <Text variant="h3">{t("log.title")}</Text>
      <View className="gap-2">
        <Text nativeID="who" variant="small">{t("log.who")}</Text>
        <View accessibilityRole="radiogroup" accessibilityLabelledBy="who" aria-labelledby="who" className="flex-row flex-wrap gap-2">
          {others.map((m) => (
            <Button
              key={m.id}
              variant={helped === m.id ? "default" : "outline"}
              accessibilityRole="radio"
              role="radio"
              accessibilityState={{ checked: helped === m.id }}
              aria-checked={helped === m.id}
              onPress={() => setHelped(m.id)}
            >
              <Text>{m.name}</Text>
            </Button>
          ))}
        </View>
      </View>
      <View className="gap-2">
        <Text nativeID="what" variant="small">{t("log.what")}</Text>
        <Input accessibilityLabel={t("log.what")} aria-labelledby="what" defaultValue="Namiddagopvang, 3 kinderen" />
      </View>
      <View className="flex-row gap-3">
        <View className="flex-1 gap-2">
          <Text nativeID="when" variant="small">{t("log.when")}</Text>
          <Input accessibilityLabel={t("log.when")} aria-labelledby="when" defaultValue="16/12/2026" />
        </View>
        <View className="flex-1 gap-2">
          <Text nativeID="hours" variant="small">{t("log.hours")}</Text>
          <Input accessibilityLabel={t("log.hours")} aria-labelledby="hours" defaultValue="4" keyboardType="decimal-pad" />
        </View>
      </View>
      <Text variant="muted">{t("log.note", { name: others.find((m) => m.id === helped)?.name ?? "" })}</Text>
      <Button size="lg">
        <Text>{t("log.submit")}</Text>
      </Button>
    </Screen>
  );
}
