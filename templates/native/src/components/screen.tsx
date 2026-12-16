import type { ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { TestBanner } from "./test-banner";

/** A scrolling page with safe-area padding and the standard Society4 spacing. */
export function Screen({ children }: { children: ReactNode }) {
  return (
    <SafeAreaView className="flex-1 bg-background" edges={["top", "bottom"]}>
      <ScrollView contentContainerClassName="gap-4 px-5 pb-24 pt-4" keyboardShouldPersistTaps="handled">
        <View className="gap-4">
          <TestBanner />
          {children}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
