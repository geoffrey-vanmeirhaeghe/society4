// SPDX-License-Identifier: EUPL-1.2
// "Log in with Society4" on the phone: OpenID Connect code flow with PKCE in the system browser
// (expo-auth-session). Tokens are kept in the phone's secure storage (Keychain / Keystore).
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import * as AuthSession from "expo-auth-session";
import * as SecureStore from "expo-secure-store";
import * as WebBrowser from "expo-web-browser";

WebBrowser.maybeCompleteAuthSession();

export interface Session {
  /** Stable Society4 person id. */
  sub: string;
  name?: string;
  locale?: string;
  /** Access token for this app's own server (send as a Bearer token). */
  accessToken: string;
  expiresAt: number;
}

export const settings = {
  issuer: process.env.EXPO_PUBLIC_SOCIETY4_ISSUER ?? "http://localhost:4000",
  clientId: process.env.EXPO_PUBLIC_SOCIETY4_CLIENT_ID ?? "my-app",
};

const STORE_KEY = "society4.session";

/** Reads the claims of an id token. The token came straight from the login over HTTPS
 *  (OpenID Connect Core 3.1.3.7), so its signature check can be left to the app server. */
function claims(idToken: string): Record<string, unknown> {
  const part = idToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
  const bytes = Uint8Array.from(atob(part.padEnd(part.length + ((4 - (part.length % 4)) % 4), "=")), (ch) => ch.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

interface AuthValue {
  session: Session | null;
  ready: boolean;
  logIn: () => Promise<void>;
  logOut: () => Promise<void>;
}
const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const discovery = AuthSession.useAutoDiscovery(settings.issuer);
  const redirectUri = AuthSession.makeRedirectUri({ scheme: "society4template", path: "auth" });
  const [request, , promptAsync] = AuthSession.useAuthRequest(
    { clientId: settings.clientId, redirectUri, scopes: ["openid", "profile"], usePKCE: true },
    discovery,
  );

  useEffect(() => {
    SecureStore.getItemAsync(STORE_KEY)
      .then((raw) => {
        const saved = raw ? (JSON.parse(raw) as Session) : null;
        if (saved && saved.expiresAt > Date.now()) setSession(saved);
      })
      .finally(() => setReady(true));
  }, []);

  const logIn = useCallback(async () => {
    if (!request || !discovery) return;
    const result = await promptAsync();
    if (result.type !== "success") return;
    const tokens = await AuthSession.exchangeCodeAsync(
      { clientId: settings.clientId, code: result.params.code, redirectUri, extraParams: { code_verifier: request.codeVerifier! } },
      discovery,
    );
    const c = claims(tokens.idToken!);
    if (c.iss !== settings.issuer || c.aud !== settings.clientId) throw new Error("Unexpected login response");
    const next: Session = {
      sub: String(c.sub),
      name: typeof c.name === "string" ? c.name : undefined,
      locale: typeof c.locale === "string" ? c.locale : undefined,
      accessToken: tokens.accessToken,
      expiresAt: Date.now() + (tokens.expiresIn ?? 3600) * 1000,
    };
    await SecureStore.setItemAsync(STORE_KEY, JSON.stringify(next));
    setSession(next);
  }, [request, discovery, promptAsync, redirectUri]);

  const logOut = useCallback(async () => {
    await SecureStore.deleteItemAsync(STORE_KEY);
    setSession(null);
  }, []);

  const value = useMemo(() => ({ session, ready, logIn, logOut }), [session, ready, logIn, logOut]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** For tests and previews: provide a fixed session without logging in. */
export function StaticAuthProvider({ session, children }: { session: Session | null; children: ReactNode }) {
  const value = useMemo(() => ({ session, ready: true, logIn: async () => {}, logOut: async () => {} }), [session]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth needs <AuthProvider>");
  return ctx;
}
