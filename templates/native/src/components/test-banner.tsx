import { View } from "react-native";
import { Text } from "@/components/ui/text";
import { useI18n } from "@/lib/i18n";

// Shown on every screen while the app is connected to the Chiado testnet, so a test build can never
// quietly pass for the real thing. Set EXPO_PUBLIC_SOCIETY4_NETWORK=gnosis only after the move to mainnet.
export const network = process.env.EXPO_PUBLIC_SOCIETY4_NETWORK ?? "chiado";

export function TestBanner() {
  const { t } = useI18n();
  if (network === "gnosis") return null;
  return (
    <View accessible accessibilityRole="text" className="rounded-lg bg-foreground px-4 py-2">
      <Text className="text-center text-sm font-semibold text-background">{t("app.testVersion")}</Text>
    </View>
  );
}
