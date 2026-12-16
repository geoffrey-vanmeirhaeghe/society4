// SPDX-License-Identifier: EUPL-1.2
import "@society4/theme/native.css";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider, StaticAuthProvider } from "@/lib/auth";
import { I18nProvider } from "@/lib/i18n";

// Screenshot previews only (EXPO_PUBLIC_PREVIEW=1): a fixed test person instead of a real login.
const preview = process.env.EXPO_PUBLIC_PREVIEW === "1";
const previewSession = { sub: "dev-ann", name: "Ann Peeters", locale: "nl", accessToken: "", expiresAt: Number.MAX_SAFE_INTEGER };
function Auth({ children }: { children: React.ReactNode }) {
  return preview ? <StaticAuthProvider session={previewSession}>{children}</StaticAuthProvider> : <AuthProvider>{children}</AuthProvider>;
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <I18nProvider>
        <Auth>
          <StatusBar style="auto" />
          <Stack screenOptions={{ headerShown: false }} />
        </Auth>
      </I18nProvider>
    </SafeAreaProvider>
  );
}
