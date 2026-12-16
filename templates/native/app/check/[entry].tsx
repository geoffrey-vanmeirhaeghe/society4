// SPDX-License-Identifier: EUPL-1.2
import { router, useLocalSearchParams } from "expo-router";
import { View } from "react-native";
import { BackLink } from "@/components/back-link";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Heading, Muted, Text } from "@/components/ui/text";
import { useI18n } from "@/lib/i18n";
import { useData } from "@/lib/use-data";

export default function Check() {
  const { entry: id } = useLocalSearchParams<{ entry: string }>();
  const { t } = useI18n();
  const { toCheck } = useData();
  const entry = toCheck.find((e) => e.id === id);
  if (!entry) return null;

  return (
    <Screen>
      <BackLink label={t("check.back")} href="/" />
      <Heading>{t("check.title")}</Heading>
      <Card>
        <Text>
          <Text className="font-bold">{entry.helper.name}</Text> {t("circle.helped")} <Text className="font-bold">{t("circle.youObject")}</Text>
        </Text>
        <Muted>
          {entry.what} · {entry.when} · {t("hours", { count: entry.hours })}
        </Muted>
      </Card>
      <View className="gap-1.5">
        <Text nativeID="reason" className="text-sm font-medium">{t("check.tell", { name: entry.helper.name })}</Text>
        <Input
          accessibilityLabel={t("check.tell", { name: entry.helper.name })}
          aria-labelledby="reason"
          multiline
          numberOfLines={4}
          className="min-h-28 py-2"
          textAlignVertical="top"
          placeholder={t("check.placeholder")}
        />
      </View>
      <Muted>{t("check.note")}</Muted>
      <Button size="lg">
        <Text>{t("check.submit")}</Text>
      </Button>
      <Button variant="link" onPress={() => router.replace("/")}>
        <Text>{t("check.fine")}</Text>
      </Button>
    </Screen>
  );
}
