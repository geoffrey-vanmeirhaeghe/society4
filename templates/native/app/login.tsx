// SPDX-License-Identifier: EUPL-1.2
import { Redirect } from "expo-router";
import { View } from "react-native";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Screen } from "@/components/screen";
import { Button } from "@/components/ui/button";
import { Heading, Text } from "@/components/ui/text";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";

export default function Login() {
  const { t } = useI18n();
  const { session, logIn } = useAuth();
  if (session) return <Redirect href="/" />;
  return (
    <Screen>
      <View className="flex-row items-center justify-between">
        <Text className="text-lg font-bold">Society4</Text>
        <LanguageSwitcher />
      </View>
      <View className="gap-4 pt-16">
        <Heading className="text-4xl">{t("landing.title")}</Heading>
        <Text className="text-lg text-muted-foreground">{t("landing.lead")}</Text>
        <Button size="lg" onPress={logIn}>
          <Text>{t("auth.login")}</Text>
        </Button>
      </View>
    </Screen>
  );
}
