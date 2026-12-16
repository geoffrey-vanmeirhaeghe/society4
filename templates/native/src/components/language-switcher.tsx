import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { LOCALES, languageNames, useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function LanguageSwitcher() {
  const { locale, setLocale, t } = useI18n();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={t("app.language")} className="flex-row gap-1">
      {LOCALES.map((code) => (
        <Button
          key={code}
          size="sm"
          variant={code === locale ? "secondary" : "ghost"}
          accessibilityRole="radio"
          role="radio"
          accessibilityLabel={languageNames[code]}
          accessibilityState={{ checked: code === locale }}
          aria-checked={code === locale}
          onPress={() => setLocale(code)}
          className="min-w-11"
        >
          <Text className={cn("uppercase", code !== locale && "text-muted-foreground")}>{code}</Text>
        </Button>
      ))}
    </View>
  );
}
