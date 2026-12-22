// SPDX-License-Identifier: EUPL-1.2
import { router, useLocalSearchParams } from "expo-router";
import { View } from "react-native";
import { BackLink } from "@/components/back-link";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Text } from "@/components/ui/text";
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
      <Text variant="h3">{t("check.title")}</Text>
      <Card>
        <CardContent>
          <Text>
            <Text className="font-bold">{entry.helper.name}</Text> {t("circle.helped")} <Text className="font-bold">{t("circle.youObject")}</Text>
          </Text>
          <CardDescription>
            {entry.what} · {entry.when} · {t("hours", { count: entry.hours })}
          </CardDescription>
        </CardContent>
      </Card>
      <View className="gap-2">
        <Text nativeID="reason" variant="small">{t("check.tell", { name: entry.helper.name })}</Text>
        <Textarea
          accessibilityLabel={t("check.tell", { name: entry.helper.name })}
          aria-labelledby="reason"
          placeholder={t("check.placeholder")}
        />
      </View>
      <Text variant="muted">{t("check.note")}</Text>
      <Button size="lg">
        <Text>{t("check.submit")}</Text>
      </Button>
      <Button variant="link" onPress={() => router.replace("/")}>
        <Text>{t("check.fine")}</Text>
      </Button>
    </Screen>
  );
}
